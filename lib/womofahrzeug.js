'use strict';
/*
 * Wohnmobil-Fahrzeugdaten (WiCAN am OBD/CAN, aufbereitet im Node-RED des Wohnmobils)
 *  - Node-RED sendet den Stand als JSON per MQTT (Thema womo/fahrzeug) an den ioBroker-MQTT-Server,
 *    hier kommt er als Datenpunkt an (Standard: mqtt.1.womo.fahrzeug, sonst automatisch gesucht).
 *  - Der Adapter legt die Werte einzeln unter <womoPrefix>.Fahrzeug an und schreibt .json fürs Dashboard.
 *  - Alarme und Hinweise (Telegram), nie mit Testwerten (demo):
 *      Einbruch: Tür, Motorhaube oder Zündung, während das Wohnmobil zu Hause abgestellt und scharf ist
 *                und keine der eingetragenen Personen daheim ist → sofort ALARM
 *      Starterbatterie länger schwach, beim Abstellen Tür offen / Handbremse gelöst / Tank knapp,
 *      Service und Ölwechsel bald fällig oder überfällig, Frost
 *  - „Werkstatt“ des Wächters schaltet alles ab.
 */
const { Basis, zahl } = require('./basis');

const meter = (a, b, c, d) => { const R = 6371e3, r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const wahr = v => v === true || v === 'true' || v === 1 || v === '1';
const ZAHLEN = { km: ['km', 'Kilometerstand'], tank: ['l', 'Diesel im Tank'], range: ['km', 'Reichweite'], vbat: ['V', 'Starterbatterie'], outTemp: ['°C', 'Außentemperatur'],
    coolant: ['°C', 'Kühlmittel'], speed: ['km/h', 'Geschwindigkeit'], rpm: ['1/min', 'Drehzahl'], serviceKm: ['km', 'Service in'], oilKm: ['km', 'Ölwechsel in'], consumption: ['l/100km', 'Verbrauch'] };
const SCHALTER = { ign: 'Zündung', handbrake: 'Handbremse angezogen', beltOpen: 'Fahrergurt offen', doorDriver: 'Fahrertür offen', doorPassenger: 'Beifahrertür offen',
    doorBody: 'Aufbautür offen', hood: 'Motorhaube offen', lowBeam: 'Abblendlicht', highBeam: 'Fernlicht', fog: 'Nebelschlusslicht', hazard: 'Warnblinker', turnL: 'Blinker links', turnR: 'Blinker rechts' };
const OEFFNUNG = { doorDriver: 'Fahrertür', doorPassenger: 'Beifahrertür', doorBody: 'Aufbautür', hood: 'Motorhaube' };
const de = (n, d = 1) => Number(n).toFixed(d).replace('.', ',');
const tsd = n => Math.round(Math.abs(n)).toLocaleString('de-DE');

class WomoFahrzeug extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Wohnmobil-Fahrzeug');
        this.cfg = cfg;
        const P = String(cfg.womoPrefix || '0_userdata.0.Wohnmobil').replace(/\.$/, '');
        this.F = P + '.Fahrzeug'; this.W = P + '.Waechter';
        this.quelle = String(cfg.womoFzId || '').trim();
        this.tg = cfg.womoTelegram || cfg.fhTelegram || cfg.egTelegram || 'telegram.0';
        this.personen = String(cfg.womoPersonen || '').split(/[,;\s]+/).filter(Boolean);
        this.takt = Number(cfg._womoTakt) || 1;
        this.einbruch = cfg.womoFzEinbruch !== false; this.hinweise = cfg.womoFzHinweise !== false; this.frostAn = cfg.womoFzFrost !== false;
        this.vbatMin = zahl(cfg.womoFzVbatMin, 12.0); this.tankMin = zahl(cfg.womoFzTankPct, 15); this.serviceBald = zahl(cfg.womoFzServiceKm, 1000); this.frostGrad = zahl(cfg.womoFzFrostGrad, 3);
        this.vor = null;          // letzter Stand (für Übergänge wie „Tür geht auf“)
        this.parkSeit = 0; this.parkGeprueft = true; this.vbatSchwachSeit = 0;
    }
    f(k) { return this.F + '.' + k; }
    w(k) { return this.W + '.' + k; }
    senden(text, knoepfe) {
        if (!this.tg) return;
        const msg = { text };
        if (knoepfe) msg.reply_markup = { inline_keyboard: [knoepfe.map(([t, d]) => ({ text: t, callback_data: d }))] };
        this.a.sendTo(this.tg, 'send', msg);
    }
    namen() { return this.personen.map(id => id.split('.').pop()).join(' und '); }
    keinerZuHause() { const da = this.personen.filter(id => this.val(id) != null); return da.length > 0 && da.every(id => !wahr(this.val(id))); }

    async quelleSuchen() {
        if (this.quelle) return true;
        for (const m of ['mqtt.*.womo.fahrzeug', '*.womo.fahrzeug']) {
            const o = await this.a.getForeignObjectsAsync(m, 'state').catch(() => ({})) || {};
            const id = Object.keys(o).sort()[0];
            if (id) { this.quelle = id; return true; }
        }
        this.quelle = 'mqtt.1.womo.fahrzeug';   // noch nicht da – wird angelegt, sobald Node-RED das erste Mal sendet
        return false;
    }

    async start() {
        const sys = await this.a.getForeignObjectAsync('system.config').catch(() => null);
        const hl = sys && sys.common ? parseFloat(sys.common.latitude) : NaN, ho = sys && sys.common ? parseFloat(sys.common.longitude) : NaN;
        this.heim = isFinite(hl) && isFinite(ho) ? [hl, ho] : null;
        const gefunden = await this.quelleSuchen();
        await this.abo(this.F + '.*');
        const anlegen = async (k, v, common) => { if (this.val(this.f(k)) == null) await this.setze(this.f(k), v, common); };
        await anlegen('Alarm', false, { type: 'boolean', role: 'indicator.alarm', name: 'Alarm: Tür/Motorhaube/Zündung, obwohl niemand zu Hause ist' });
        await anlegen('AlarmText', '', { type: 'string', role: 'text', name: 'Grund des Alarms' });
        await anlegen('Gemeldet', '{}', { type: 'string', role: 'json', name: 'bereits gemeldete Hinweise (intern)' });
        try { this.gem = JSON.parse(this.val(this.f('Gemeldet')) || '{}') || {}; } catch (e) { this.gem = {}; }
        await this.abo(this.quelle);
        for (const k of ['Scharf', 'Werkstatt', 'Abstellort']) await this.abo(this.w(k));
        for (const p of this.personen) await this.abo(p);
        this.on(this.quelle, () => this.neu());
        this.on(this.w('Werkstatt'), () => this.pruefen());
        this.personen.forEach(p => this.on(p, () => this.pruefen()));
        this.alle(() => this.pruefen(), 60000 * this.takt);
        this.nachher(() => this.neu(true), 1500 * this.takt);
        this.log(`gestartet: Fahrzeugdaten aus ${this.quelle}${gefunden ? '' : ' (noch nicht vorhanden – kommt, sobald Node-RED im Wohnmobil sendet)'}`);
        return true;
    }

    lesen() {
        let d = null; try { d = JSON.parse(this.val(this.quelle) || 'null'); } catch (e) { d = null; }
        if (!d || typeof d !== 'object') return null;
        if (d.state !== 'ok' || !d.vals || typeof d.vals !== 'object') return { leer: true };
        return { demo: !!d.demo, seen: Number(d.seen) || 0, tankMax: Number(d.tankMax) > 0 ? Number(d.tankMax) : 90, vals: d.vals, ts: d.ts || {}, gesendet: Number(d.gesendet) || 0 };
    }

    /** neuer Stand von Node-RED: einzelne Datenpunkte schreiben, dann prüfen */
    async neu(start) {
        if (this.gestoppt) return;
        const d = this.lesen(); if (!d) return;
        if (d.leer) {
            await this.setze(this.f('json'), JSON.stringify({ state: 'none' }), { type: 'string', role: 'json', name: 'Fahrzeugdaten fürs Dashboard' });
            this.vor = null; return;
        }
        const v = d.vals;
        for (const [k, [unit, name]] of Object.entries(ZAHLEN)) if (typeof v[k] === 'number' && isFinite(v[k])) await this.setze(this.f(k), v[k], { type: 'number', role: 'value', unit, name });
        for (const [k, name] of Object.entries(SCHALTER)) if (typeof v[k] === 'boolean') await this.setze(this.f(k), v[k], { type: 'boolean', role: 'indicator', name });
        await this.setze(this.f('seen'), d.seen, { type: 'number', role: 'value.time', name: 'letzter Empfang vom Fahrzeug' });
        await this.setze(this.f('demo'), d.demo, { type: 'boolean', role: 'indicator', name: 'Testwerte aus Node-RED' });
        if (typeof v.tank === 'number') await this.setze(this.f('tankProzent'), Math.round(v.tank / d.tankMax * 100), { type: 'number', role: 'value', unit: '%', name: 'Diesel in %' });
        await this.setze(this.f('json'), JSON.stringify({ state: 'ok', demo: d.demo, seen: d.seen, tankMax: d.tankMax, vals: v, ts: d.ts }), { type: 'string', role: 'json', name: 'Fahrzeugdaten fürs Dashboard' });
        await this.pruefen(d, start);
    }

    gemerkt(k, wert) { if (this.gem[k] === wert) return false; this.gem[k] = wert; this.setze(this.f('Gemeldet'), JSON.stringify(this.gem)); return true; }

    async pruefen(d, start) {
        if (this.gestoppt) return;
        d = d || this.lesen(); if (!d || d.leer) return;
        const v = d.vals, jetzt = Date.now(), werkstatt = wahr(this.val(this.w('Werkstatt')));
        const frisch = (k, min) => { const t = Number(d.ts[k]) || d.seen; return t && jetzt - t < min * 60000 * this.takt; };
        const vor = this.vor; this.vor = { vals: Object.assign({}, v), demo: d.demo };
        let alarm = wahr(this.val(this.f('Alarm')));
        if (alarm && (werkstatt || !this.keinerZuHause())) { await this.setze(this.f('Alarm'), false); await this.setze(this.f('AlarmText'), ''); alarm = false; }
        if (d.demo || werkstatt) { this.parkSeit = 0; this.parkGeprueft = true; return; }

        // 1. Einbruch: zu Hause abgestellt, scharf, niemand daheim – und jetzt geht eine Tür auf oder die Zündung an
        if (this.einbruch && vor && !vor.demo && !alarm) {
            let ort = null; try { ort = JSON.parse(this.val(this.w('Abstellort')) || 'null'); } catch (e) { ort = null; }
            const zuHause = !!(ort && this.heim && meter(ort.lat, ort.lon, this.heim[0], this.heim[1]) <= 300);
            const lage = wahr(this.val(this.w('Scharf'))) && zuHause && this.keinerZuHause();
            const auf = Object.keys(OEFFNUNG).filter(k => v[k] === true && vor.vals[k] !== true && frisch(k, 10)).map(k => OEFFNUNG[k]);
            if (v.ign === true && vor.vals.ign !== true && frisch('ign', 10)) auf.push('Zündung');
            if (lage && auf.length) {
                const was = auf.join(', ');
                await this.setze(this.f('Alarm'), true); await this.setze(this.f('AlarmText'), was + (auf.length > 1 || auf[0] === 'Zündung' ? '' : ' geöffnet'));
                this.senden(`🚨 ALARM Wohnmobil: ${auf[0] === 'Zündung' && auf.length === 1 ? 'Zündung eingeschaltet' : was + ' geöffnet'}, obwohl ${this.namen()} nicht daheim ${this.personen.length > 1 ? 'sind' : 'ist'}!`, [['🔧 Ist in der Werkstatt', 'womo_werkstatt']]);
                this.log('ALARM: ' + was + ' – Wohnmobil zu Hause, niemand daheim', 'warn');
            }
        }

        // 2. Abstellen: 10 Min nach „Zündung aus“ Türen, Handbremse und Tank prüfen (einmal je Abstellen)
        if (vor && vor.vals.ign === true && v.ign === false) { this.parkSeit = jetzt; this.parkGeprueft = false; }
        if (v.ign === true) { this.parkSeit = 0; this.parkGeprueft = true; }
        if (this.hinweise && !this.parkGeprueft && this.parkSeit && jetzt - this.parkSeit >= 10 * 60000 * this.takt) {
            this.parkGeprueft = true;
            const p = Object.keys(OEFFNUNG).filter(k => v[k] === true).map(k => OEFFNUNG[k] + ' offen');
            if (v.handbrake === false) p.push('Handbremse gelöst');
            if (typeof v.tank === 'number' && v.tank / d.tankMax * 100 < this.tankMin) p.push(`Tank nur noch ${Math.round(v.tank / d.tankMax * 100)} % (${de(v.tank, 0)} l)`);
            if (p.length) this.senden('🚐 Wohnmobil abgestellt: ' + p.join(', ') + '.');
        }

        // 3. Starterbatterie: bei Zündung aus 30 Min unter der Schwelle → höchstens einmal am Tag
        if (this.hinweise && typeof v.vbat === 'number' && v.ign !== true && frisch('vbat', 120) && v.vbat < this.vbatMin) {
            if (!this.vbatSchwachSeit) this.vbatSchwachSeit = jetzt;
            if (jetzt - this.vbatSchwachSeit >= 30 * 60000 * this.takt && jetzt - (Number(this.gem.vbat) || 0) >= 86400000 * this.takt) {
                this.gemerkt('vbat', jetzt);
                this.senden(`🔋 Wohnmobil: Starterbatterie nur noch ${de(v.vbat)} V – bitte laden oder Landstrom anstecken.`);
            }
        } else if (typeof v.vbat === 'number' && v.vbat >= this.vbatMin + 0.3) this.vbatSchwachSeit = 0;

        // 4. Service und Ölwechsel: einmal bei „bald“, einmal bei „überfällig“
        if (this.hinweise) for (const [k, name] of [['serviceKm', 'Service'], ['oilKm', 'Ölwechsel']]) {
            const km = v[k]; if (typeof km !== 'number') continue;
            const stufe = km < 0 ? 'faellig' : km < this.serviceBald ? 'bald' : '';
            if (!(k in this.gem)) { this.gemerkt(k, stufe); continue; }   // allererster Wert: nur merken, nicht gleich melden
            if (this.gemerkt(k, stufe) && stufe) this.senden(stufe === 'faellig' ? `🔧 Wohnmobil: ${name} ist seit ${tsd(km)} km überfällig.` : `🔧 Wohnmobil: ${name} in ${tsd(km)} km fällig.`);
        }

        // 5. Frost: Außentemperatur (nur frisch, der Bus schläft sonst) unter der Schwelle → einmal je Kälteperiode
        if (this.frostAn && typeof v.outTemp === 'number' && frisch('outTemp', 180)) {
            if (v.outTemp < this.frostGrad && !this.gem.frost) { this.gemerkt('frost', true); this.senden(`❄️ Wohnmobil: Außentemperatur ${de(v.outTemp)} °C – Frostgefahr. Wasser abgelassen bzw. Heizung an?`); }
            else if (v.outTemp > this.frostGrad + 5 && this.gem.frost) this.gemerkt('frost', false);
        }
    }
}
module.exports = { WomoFahrzeug };
