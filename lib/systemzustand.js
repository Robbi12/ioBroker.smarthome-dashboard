'use strict';
/*
 * Systemzustand – sammelt Ausfälle nur für die Anzeige im Dashboard (keine Nachrichten):
 *  • Adapter-Instanz eingeschaltet, läuft aber nicht / hat keine Verbindung
 *  • Shelly offline, Sonoff offline, Zigbee-Gerät nicht erreichbar
 *  • Bluetooth-Kontakt (Shelly BLU) meldet sich lange nicht
 *  • Tedee-Bridge nicht erreichbar, Wohnmobil-Tracker meldet sich lange nicht
 *  • tado: Batterie eines Thermostats schwach (alle Geräte je Raum: devices.<Seriennummer>.batteryState = LOW)
 * Ein Problem erscheint erst, wenn es länger als <Wartezeit> besteht (kurze Aussetzer bleiben unsichtbar).
 * Ergebnis: <Adapter>.system.probleme (JSON-Liste {id, art, text, seit}) und .anzahl
 * Ausblenden: <Adapter>.system.ausgeblendet (JSON-Liste {id, text}) – wird vom Dashboard geschrieben („Ausblenden“-Knopf)
 */
const { zahl } = require('./basis');

class Systemzustand {
    constructor(adapter, cfg) {
        this.a = adapter; this.cfg = cfg;
        this.warten = zahl(cfg.sysWartenMin, 10) * 60000 * (Number(cfg._sysTakt) || 1);
        this.bleStd = zahl(cfg.sysBleStunden, 48); this.trackerStd = zahl(cfg.sysTrackerStunden, 26);
        this.tedee = String(cfg.sysTedee || cfg.tedeePrefix || '0_userdata.0.Tedee').replace(/\.$/, '');
        this.ignor = String(cfg.sysIgnorieren || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
        this.seit = new Map(); this.aus = [];
        this.takt = Number(cfg._sysTakt) || 1;
    }
    async start() {
        for (const [id, name, type] of [['system.probleme', 'Systemzustand: aktuelle Probleme (JSON)', 'string'], ['system.anzahl', 'Systemzustand: Anzahl Probleme', 'number']])
            await this.a.setObjectNotExistsAsync(id, { type: 'state', common: { name, type, role: type === 'number' ? 'value' : 'json', read: true, write: false }, native: {} });
        await this.a.setObjectNotExistsAsync('system.ausgeblendet', { type: 'state', common: { name: 'Systemzustand: ausgeblendete Meldungen (JSON)', type: 'string', role: 'json', read: true, write: true, def: '[]' }, native: {} });
        const ag = await this.a.getStateAsync('system.ausgeblendet').catch(() => null);
        this.ausLesen(ag && ag.val);
        if (!ag || ag.val == null) await this.a.setStateAsync('system.ausgeblendet', '[]', true);
        this.a.subscribeStates('system.ausgeblendet');
        this.iv = setInterval(() => this.pruefen().catch(e => this.a.log.warn('Systemzustand: ' + e.message)), 60000 * this.takt);
        this.t0 = setTimeout(() => this.pruefen().catch(() => {}), 20000 * this.takt);
        this.a.log.info('Systemzustand: gestartet (nur Anzeige im Dashboard)');
        return true;
    }
    ausLesen(v) { let l = []; try { l = JSON.parse(v || '[]'); } catch (e) { /* kaputt → leer */ } this.aus = (Array.isArray(l) ? l : []).map(x => typeof x === 'string' ? x : x && x.id).filter(Boolean).map(String); }
    stateChange(id, state) {   // sonst fragt das Modul selbst ab
        if (!state || state.ack || id !== this.a.namespace + '.system.ausgeblendet') return;
        this.ausLesen(state.val);
        this.a.setStateAsync('system.ausgeblendet', state.val, true).catch(() => {});
        this.zuletzt = null; this.pruefen().catch(() => {});
    }
    async stop() { clearInterval(this.iv); clearTimeout(this.t0); }
    name(objs, id, ebenen) { const dev = id.split('.').slice(0, ebenen).join('.'); const n = objs[dev] && objs[dev].common && objs[dev].common.name; return (typeof n === 'object' ? (n.de || n.en) : n) || dev.split('.').pop(); }
    ignoriert(id) { return this.ignor.some(m => id.startsWith(m)) || this.aus.includes(id); }

    async pruefen() {
        const a = this.a, jetzt = Date.now(), roh = [];
        const st = async m => (await a.getForeignStatesAsync(m).catch(() => ({}))) || {};
        const ob = async (m, t) => (await a.getForeignObjectsAsync(m, t).catch(() => ({}))) || {};
        // Adapter-Instanzen
        const inst = await ob('system.adapter.*', 'instance'), alive = await st('system.adapter.*.alive');
        for (const [id, o] of Object.entries(inst)) {
            const c = o.common || {}, i = id.replace('system.adapter.', '');
            if (!c.enabled || c.mode !== 'daemon' || i.startsWith(a.namespace)) continue;
            if (alive[id + '.alive'] && alive[id + '.alive'].val === false) roh.push({ id: i, art: 'adapter', text: `Adapter ${i} läuft nicht`, ab: alive[id + '.alive'].lc });
            else { const cn = await a.getForeignStateAsync(i + '.info.connection').catch(() => null);
                if (cn && cn.val === false) roh.push({ id: i, art: 'adapter', text: `Adapter ${i}: keine Verbindung`, ab: cn.lc }); }
        }
        // Geräte
        const sh = await st('shelly.*.online'), shO = Object.keys(sh).length ? await ob('shelly.*', 'device') : {};
        for (const [id, s] of Object.entries(sh)) if (s && s.val === false) roh.push({ id: id.replace(/\.online$/, ''), art: 'shelly', text: `Shelly „${this.name(shO, id, 3)}“ offline`, ab: s.lc });
        const so = await st('sonoff.*.alive'), soO = Object.keys(so).length ? await ob('sonoff.*', 'channel') : {};
        for (const [id, s] of Object.entries(so)) if (s && s.val === false && id.split('.').length === 4) roh.push({ id: id.replace(/\.alive$/, ''), art: 'sonoff', text: `Sonoff „${this.name(soO, id, 3)}“ offline`, ab: s.lc });
        const zb = await st('zigbee2mqtt.*.available'), zbO = Object.keys(zb).length ? await ob('zigbee2mqtt.*', 'device') : {};
        for (const [id, s] of Object.entries(zb)) if (s && s.val === false) {
            // „available“ kann hängen bleiben, obwohl das Gerät weiter Werte schickt → kam nach dem Ausfall noch etwas an, gilt es als erreichbar
            const dev = id.replace(/\.available$/, ''), alle = await st(dev + '.*');
            const neuester = Math.max(0, ...Object.entries(alle).filter(([k, v]) => k !== id && v && v.ack !== false).map(([, v]) => v.ts || 0));
            if (neuester > (s.lc || 0) + 60000) { if (!this.zbHinweis) this.zbHinweis = new Set(); if (!this.zbHinweis.has(dev)) { this.zbHinweis.add(dev); this.a.log.info(`Systemzustand: ${dev} meldet „nicht erreichbar“, schickt aber weiter Werte – wird nicht angezeigt`); } continue; }
            roh.push({ id: dev, art: 'zigbee', text: `Zigbee „${this.name(zbO, id, 3)}“ nicht erreichbar`, ab: s.lc }); }
        // Bluetooth-Kontakte: letzter Empfang
        const ble = await st('shelly.*.ble.*.receivedBy');
        for (const [id, s] of Object.entries(ble)) {
            if (!s || !s.ts) continue;
            const h = (jetzt - s.ts) / 3600000;
            if (h >= this.bleStd) roh.push({ id: id.replace(/\.receivedBy$/, ''), art: 'ble', text: `Bluetooth-Kontakt meldet sich seit ${Math.round(h)} Std nicht`, festSeit: s.ts });
        }
        // Tedee-Bridge
        const tb = await a.getForeignStateAsync(this.tedee + '.bridge.isConnected').catch(() => null);
        if (tb && tb.val === false) roh.push({ id: this.tedee + '.bridge', art: 'tedee', text: 'Tedee-Bridge nicht erreichbar – Haustür lässt sich nicht öffnen', ab: tb.lc });
        // tado: Batterie schwach – jedes Gerät eines Raums (Raumthermostat, Heizkörperthermostate)
        const tb2 = await st('tado.*.Rooms.*.devices.*.batteryState');
        for (const [id, s] of Object.entries(tb2)) {
            if (!s || String(s.val).toUpperCase() !== 'LOW') continue;
            const dev = id.replace(/\.batteryState$/, ''), raum = dev.replace(/\.devices\..*$/, '');
            const rn = await a.getForeignStateAsync(raum + '.name').catch(() => null), ty = await a.getForeignStateAsync(dev + '.deviceType').catch(() => null);
            const art = /^RU/.test(String(ty && ty.val || dev.split('.').pop())) ? 'Raumthermostat' : /^VA/.test(String(ty && ty.val || dev.split('.').pop())) ? 'Heizkörperthermostat' : 'Gerät';
            roh.push({ id: dev, art: 'batterie', text: `tado ${rn && rn.val ? '„' + rn.val + '“' : 'Raum ' + raum.split('.').pop()}: Batterie schwach (${art} ${dev.split('.').pop()})`, festSeit: s.lc || jetzt });
        }
        // Wohnmobil-Tracker
        const tr = await st('traccar.*.devices.*.last_update');
        for (const [id, s] of Object.entries(tr)) {
            const lu = Number(s && s.val); if (!lu) continue;
            const h = (jetzt - lu) / 3600000;
            if (h >= this.trackerStd) roh.push({ id: id.replace(/\.last_update$/, ''), art: 'tracker', text: `Wohnmobil-Tracker meldet sich seit ${Math.round(h)} Std nicht`, festSeit: lu });
        }
        // erst nach der Wartezeit anzeigen
        const aktuell = new Set(), liste = [];
        for (const p of roh) {
            if (this.ignor.some(m => p.id.startsWith(m))) continue;
            aktuell.add(p.id);
            // seit wann der Zustand so ist (lc des Datenpunkts) – ein Neustart des Adapters beginnt die Wartezeit nicht von vorn
            if (!this.seit.has(p.id)) this.seit.set(p.id, p.festSeit || (p.ab > 0 && p.ab <= jetzt ? p.ab : jetzt));
            if (this.aus.includes(p.id)) continue;   // ausgeblendet: Zeit läuft weiter, erscheint beim Wieder-Anzeigen sofort
            const seit = this.seit.get(p.id);
            if (p.festSeit || jetzt - seit >= this.warten) liste.push({ id: p.id, art: p.art, text: p.text, seit });
        }
        for (const k of [...this.seit.keys()]) if (!aktuell.has(k)) this.seit.delete(k);
        liste.sort((x, y) => x.seit - y.seit);
        const txt = JSON.stringify(liste);
        if (txt !== this.zuletzt) { this.zuletzt = txt; await a.setStateAsync('system.probleme', txt, true); await a.setStateAsync('system.anzahl', liste.length, true); }
    }
}
module.exports = { Systemzustand };
