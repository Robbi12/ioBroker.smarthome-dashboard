'use strict';
/*
 * Haustür – Schritt 3 des Adapters (vorher die Scripts Tedee_Direkt, Tedee_Aktivitaet, Status_Tueroeffner,
 * Lichtschaltung_Gang_Vorhaus und Tueroeffnung_Licht_draussen)
 *
 *  • Tedee-Schloss über die lokale Bridge (Echtzeit per Webhook + Abfrage), Knöpfe Absperren/Öffnen/Falle
 *  • Tedee-Cloud: wer hat wie geöffnet (Aktivitätsprotokoll)
 *  • Doorbird-Fingerabdruck/Chip → Falle ziehen, „zuletzt geöffnet von …“, Verlauf
 *  • Licht: Bewegungsmelder mit Nachlauf und Handschalter-Schutz, beim Öffnen der Haustür an, wenn es dunkel ist
 *
 * Probebetrieb: das Schloss wird abgefragt und per eigenem Webhook gemeldet, alles landet unter
 * smarthome-dashboard.<inst>.probe.* – es wird aber NICHTS geschaltet und keine Falle gezogen.
 * Was der Adapter tun würde, steht im Log („Probe: …“). Abweichungen zu den Scripts ebenfalls.
 */
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const os = require('os');

const STATE_TXT = { 0: 'nicht kalibriert', 1: 'kalibriert', 2: 'aufgesperrt', 3: 'halb gesperrt', 4: 'sperrt auf',
    5: 'sperrt ab', 6: 'abgesperrt', 7: 'Falle gezogen', 8: 'zieht Falle', 9: 'unbekannt', 18: 'Update', 255: 'Falle zurück' };
const DOOR_TXT = { 0: 'kein Türsensor', 1: 'Türsensor getrennt', 2: 'offen', 3: 'zu', 4: 'Türsensor nicht kalibriert' };

// Tedee-Ereignisnummern der Cloud → [Text, öffnet die Tür?]
const EVENTS = {
    32: ['per App abgesperrt', false], 33: ['per App entsperrt', true],
    34: ['per Knopf am Schloss abgesperrt', false], 35: ['per Knopf am Schloss entsperrt', true],
    36: ['automatisch abgesperrt', false], 37: ['automatisch entsperrt (Auto-Unlock)', true],
    38: ['von Hand abgesperrt (Schlüssel/Drehknauf)', false], 39: ['von Hand aufgesperrt (Schlüssel/Drehknauf)', true],
    40: ['blockiert', false], 47: ['von Hand halb geöffnet', true], 48: ['per Knopf halb geöffnet', true], 49: ['automatisch halb geöffnet', true],
    51: ['Türfalle per App eingezogen', true], 52: ['Türfalle automatisch gezogen (Auto-Unlock)', true], 53: ['Türfalle von Hand gezogen', true],
    87: ['Türfalle automatisch gezogen (Auto-Unlock)', true], 46: ['Laden gestartet', false], 50: ['Laden beendet', false],
    54: ['per App halb geöffnet', true], 55: ['automatisch geöffnet (Auto-Unlock)', true], 56: ['Absperren verschoben', false],
    57: ['per HomeKit entsperrt', true], 59: ['per HomeKit abgesperrt', false], 60: ['per HomeKit geöffnet', true],
    61: ['per PIN entsperrt', true], 62: ['falsche PIN eingegeben', false], 63: ['per PIN geöffnet', true], 64: ['per PIN halb geöffnet', true],
    65: ['per Tastatur mit PIN abgesperrt', false], 66: ['per Tastatur abgesperrt', false],
    226: ['per Zugangslink abgesperrt', false], 227: ['über ioBroker entsperrt', true], 228: ['per Zugangslink entsperrt', true],
    229: ['über ioBroker entsperrt', true], 230: ['per Zugangslink geöffnet', true], 231: ['Türfalle per Bridge eingezogen', true],
    232: ['per Zugangslink halb geöffnet', true], 233: ['über ioBroker halb geöffnet', true], 234: ['per Zugangslink automatisch geöffnet', true], 235: ['über ioBroker automatisch geöffnet', true],
};
const UEBER_IOBROKER = [227, 229, 231, 233, 235];

// Sonnenauf-/-untergang (NOAA-Näherung, genau auf ~1 Min) – ersetzt getAstroDate()
function sonne(datum, lat, lon) {
    const rad = Math.PI / 180, tag = Math.floor((Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()) - Date.UTC(datum.getFullYear(), 0, 0)) / 864e5);
    const g = 2 * Math.PI / 365 * (tag - 1);
    const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dek = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const c = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(dek)) - Math.tan(lat * rad) * Math.tan(dek);
    if (c > 1 || c < -1) return null;
    const ha = Math.acos(c) / rad, mitternacht = Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate());
    return { auf: new Date(mitternacht + (720 - 4 * (lon + ha) - eqt) * 60000), unter: new Date(mitternacht + (720 - 4 * (lon - ha) - eqt) * 60000) };
}

class Haustuer {
    constructor(adapter, cfg) {
        this.a = adapter;
        const n = (v, d) => { const x = Number(v); return v === '' || v == null || isNaN(x) ? d : x; };
        this.probe = cfg.haustuerProbe !== false;
        const ns = adapter.namespace;
        this.liveT = (cfg.tedeePrefix || '0_userdata.0.Tedee').replace(/\.$/, '');
        this.liveD = (cfg.doorbirdPrefix || '0_userdata.0.Doorbird').replace(/\.$/, '');
        this.T = this.probe ? `${ns}.probe.Tedee` : this.liveT;      // Schloss-Datenpunkte
        this.D = this.probe ? `${ns}.probe.Doorbird` : this.liveD;    // „zuletzt geöffnet“, Verlauf
        this.c = {
            ip: String(cfg.tedeeIp || '').trim(), port: n(cfg._tedeePort, 80), token: cfg.tedeeToken || '', verschl: cfg.tedeeVerschluesselt !== false,
            hookPort: n(cfg.webhookPort, 8098), meineIp: String(cfg.iobrokerIp || '').trim(), abfrage: Math.max(15, n(cfg.tedeeAbfrageSek, 60)),
            key: cfg.tedeeKey || '', deviceId: n(cfg.tedeeDeviceId, 0), aktMin: Math.max(5, n(cfg.aktivitaetMin, 15)), api: cfg._tedeeApi || '',
            namen: Object.fromEntries(String(cfg.tedeeNamen || '').split(/[,;\n]/).map(x => x.split('=').map(s => s.trim())).filter(x => x[0] && x[1])),
            zutritte: (cfg.doorbirdZutritte || []).filter(z => z && z.dp),
            fallePerDoorbird: cfg.fallePerDoorbird !== false,
            lux: cfg.luxDp || '', luxGrenze: n(cfg.luxGrenze, 150), nacht: cfg.nachtDp || '', daemmerung: n(cfg.daemmerungMin, 30),
            lichter: (cfg.lichter || []).filter(l => l && l.licht).map(l => ({ name: l.name || l.licht, licht: l.licht, bwm: l.bwm || '',
                nachlauf: n(l.nachlaufSek, 90) * 1000, tuer: l.tuer !== false, lux: l.lux !== false })),
        };
        this.cache = new Map(); this.da = new Set(); this.handler = new Map(); this.muster = []; this.timer = [];
        this.schloesser = {}; this.letzteAkt = 0; this.aktFehler = ''; this.gemeldet = new Set(); this.aktWarte = [];
        this.letzterDoorbird = 0; this.letztesOeffnen = 0; this.resetTimer = {};
        this.licht = {};   // name -> { manuell, timer, block }
        this.vergleich = {};
    }

    // ---------- Umgebung ----------
    log(t, lvl = 'info') { (this.a.log[lvl] || this.a.log.info)('Haustür: ' + t); }
    getState(id) { return id ? this.cache.get(id) || null : null; }
    val(id) { const s = this.getState(id); return s ? s.val : null; }
    on(id, fn) { if (!this.handler.has(id)) this.handler.set(id, []); this.handler.get(id).push(fn); }
    async laden(m) {
        const objs = await this.a.getForeignObjectsAsync(m, 'state').catch(() => ({})) || {};
        Object.keys(objs).forEach(id => this.da.add(id));
        const st = await this.a.getForeignStatesAsync(m).catch(() => ({})) || {};
        for (const [id, s] of Object.entries(st)) if (s) this.cache.set(id, s);
    }
    async abo(m) { if (!m || this.muster.includes(m)) return; this.muster.push(m); await this.laden(m); this.a.subscribeForeignStates(m); }
    stateChange(id, state) {
        if (!this.muster.length) return;
        const alt = this.cache.get(id);
        if (state) { this.da.add(id); this.cache.set(id, state); } else this.cache.delete(id);
        if (!state || state.from === 'system.adapter.' + this.a.namespace) return;
        const fns = this.handler.get(id); if (fns) fns.forEach(f => { try { f({ id, state, oldState: alt }); } catch (e) { this.log(e.message, 'warn'); } });
    }
    /** Datenpunkt anlegen (falls nötig) und schreiben – nur bei Änderung */
    async setze(id, val, common) {
        if (!this.da.has(id)) {
            await this.a.setForeignObjectNotExistsAsync(id, { type: 'state', common: Object.assign({ read: true, write: false }, common || {}), native: {} });
            this.da.add(id);
        }
        const alt = this.cache.get(id);
        if (alt && alt.val === val && alt.ack) return;
        const now = Date.now();
        this.cache.set(id, { val, ack: true, ts: now, lc: alt && alt.val === val ? alt.lc : now });
        await this.a.setForeignStateAsync(id, val, true).catch(e => this.log(`${id} nicht schreibbar – ${e.message}`, 'warn'));
    }
    schalte(id, val) {   // Befehl an ein Gerät (ack = false)
        this.cache.set(id, Object.assign({}, this.cache.get(id), { val, ack: false, ts: Date.now() }));
        return this.a.setForeignStateAsync(id, val, false).catch(e => this.log(`${id} nicht schaltbar – ${e.message}`, 'warn'));
    }
    nachher(fn, ms) { const t = setTimeout(() => { this.timer = this.timer.filter(x => x !== t); if (!this.gestoppt) fn(); }, ms); this.timer.push(t); return t; }

    // ---------- Tedee Bridge ----------
    apiKey() { if (!this.c.verschl) return this.c.token; const ts = Date.now(); return crypto.createHash('sha256').update(this.c.token + ts).digest('hex') + ts; }
    bridge(method, path, body) {
        return new Promise((resolve, reject) => {
            const data = body ? JSON.stringify(body) : null;
            const req = http.request({ host: this.c.ip, port: this.c.port, path: '/v1.0' + path, method, timeout: 8000,
                headers: Object.assign({ accept: 'application/json', api_token: this.apiKey() }, data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) }, res => {
                let txt = ''; res.on('data', c => txt += c);
                res.on('end', () => {
                    if (res.statusCode === 401) return reject(new Error('Token falsch (401)'));
                    if (res.statusCode >= 300) return reject(new Error('HTTP ' + res.statusCode + ' ' + txt.slice(0, 120)));
                    try { resolve(txt ? JSON.parse(txt) : null); } catch (e) { resolve(txt); }
                });
            });
            req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
            req.on('error', reject);
            if (data) req.write(data);
            req.end();
        });
    }
    async schlossSchreiben(l) {
        if (l.id == null) return;
        const B = `${this.T}.${l.id}`;
        if (!this.schloesser[l.id]) { this.schloesser[l.id] = l.name || String(l.id); await this.knoepfeAnlegen(l.id); if (!this.c.deviceId) this.c.deviceId = l.id; }
        if (l.name != null) await this.setze(B + '.name', String(l.name), { type: 'string', role: 'text', name: 'Name' });
        if (l.state != null) {
            const alt = this.val(B + '.state');
            await this.setze(B + '.state', l.state, { type: 'number', role: 'value.lock', name: 'Zustand', states: STATE_TXT });
            await this.setze(B + '.stateText', STATE_TXT[l.state] || String(l.state), { type: 'string', role: 'text', name: 'Zustand (Text)' });
            await this.setze(B + '.locked', l.state === 6, { type: 'boolean', role: 'sensor.lock', name: 'Abgesperrt' });
            if (alt !== l.state) {
                await this.setze(B + '.lastChange', Date.now(), { type: 'number', role: 'value.time', name: 'Letzte Änderung' });
                this.schlossGeaendert(Number(l.id), l.state, alt);
            }
            if (l.state === 7 || l.state === 8) {
                const z = Number(this.val(B + '.zuletztGeoeffnet'));
                if (!z || Date.now() - z > 15000) await this.setze(B + '.zuletztGeoeffnet', Date.now(), { type: 'number', role: 'value.time', name: 'Zuletzt geöffnet (Falle gezogen)' });
            }
        }
        if (l.jammed != null) await this.setze(B + '.jammed', !!l.jammed, { type: 'boolean', role: 'indicator.alarm', name: 'Blockiert' });
        if (l.doorState != null) {
            await this.setze(B + '.doorState', l.doorState, { type: 'number', role: 'value', name: 'Türsensor', states: DOOR_TXT });
            await this.setze(B + '.doorOpen', l.doorState === 2, { type: 'boolean', role: 'sensor.door', name: 'Tür offen' });
        }
        if (l.batteryLevel != null) await this.setze(B + '.batteryLevel', l.batteryLevel, { type: 'number', role: 'value.battery', unit: '%', name: 'Batterie' });
        if (l.isCharging != null) await this.setze(B + '.isCharging', !!l.isCharging, { type: 'boolean', role: 'indicator', name: 'Lädt' });
        if (l.isConnected != null) await this.setze(B + '.isConnected', !!l.isConnected, { type: 'boolean', role: 'indicator.reachable', name: 'Verbunden' });
        if (l.rssi != null) await this.setze(B + '.rssi', l.rssi, { type: 'number', role: 'value', unit: 'dBm', name: 'Funksignal' });
        if (l.version != null) await this.setze(B + '.version', String(l.version), { type: 'string', role: 'text', name: 'Firmware' });
        const s = l.deviceSettings;
        if (s) {
            if (s.autoLockEnabled != null) await this.setze(B + '.autoLock', !!s.autoLockEnabled, { type: 'boolean', role: 'indicator', name: 'Automatisch absperren' });
            if (s.autoLockDelay != null) await this.setze(B + '.autoLockDelay', s.autoLockDelay, { type: 'number', role: 'value', unit: 's', name: 'Verzögerung Auto-Absperren' });
            if (s.autoPullSpringEnabled != null) await this.setze(B + '.autoPull', !!s.autoPullSpringEnabled, { type: 'boolean', role: 'indicator', name: 'Falle automatisch ziehen' });
        }
    }
    async knoepfeAnlegen(id) {
        const B = `${this.T}.${id}.remote`;
        const K = { lock: ['Absperren', () => this.aktion(id, 'lock')], unlock: ['Aufsperren (ohne Falle)', () => this.aktion(id, 'unlock', 3)],
            open: ['Öffnen (aufsperren + Falle)', () => this.oeffnen(id)], pull: ['Falle ziehen', () => this.aktion(id, 'pull')], refresh: ['Aktualisieren', () => this.abfragen()] };
        for (const [k, [name, fn]] of Object.entries(K)) {
            const sid = B + '.' + k;
            await this.a.setForeignObjectNotExistsAsync(sid, { type: 'state', common: { type: 'boolean', role: 'button', read: true, write: true, name, def: false }, native: {} });
            this.da.add(sid);
            this.on(sid, o => { if (o.state.val === true && !o.state.ack) { this.a.setForeignStateAsync(sid, false, true).catch(() => {}); fn(); } });
        }
        await this.abo(B + '.*');
    }
    async oeffnen(id) {
        const B = `${this.T}.${id}`;
        if (Number(this.val(B + '.state')) === 2) return this.aktion(id, 'pull');
        const autoPull = this.val(B + '.autoPull') === true;
        await this.aktion(id, 'unlock', 4);
        if (autoPull) return;
        const start = Date.now();
        const warte = setInterval(() => {
            if (this.gestoppt) return clearInterval(warte);
            if (Number(this.val(B + '.state')) === 2) { clearInterval(warte); this.aktion(id, 'pull'); }
            else if (Date.now() - start > 20000) { clearInterval(warte); this.log('Öffnen – Schloss wurde nicht aufgesperrt', 'warn'); }
        }, 500);
    }
    async aktion(id, was, mode) {
        const pfad = `/lock/${id}/${was}` + (mode != null ? '?mode=' + mode : '');
        try { await this.bridge('POST', pfad); this.log(`${this.schloesser[id] || id} → ${was}${mode != null ? ' (mode ' + mode + ')' : ''}`); }
        catch (e) { this.log(`${was} fehlgeschlagen – ${e.message}`, 'warn'); }
        [1500, 4000, 9000].forEach(ms => this.nachher(() => this.abfragen(), ms));
    }
    async abfragen() {
        try {
            const locks = await this.bridge('GET', '/lock');
            for (const l of locks || []) await this.schlossSchreiben(l);
            if (this.fehler) this.log('Tedee-Bridge wieder erreichbar');
            this.fehler = 0;
            await this.setze(this.T + '.bridge.isConnected', true, { type: 'boolean', role: 'indicator.reachable', name: 'Bridge erreichbar' });
        } catch (e) {
            this.fehler = (this.fehler || 0) + 1;
            if (this.fehler === 1 || this.fehler % 30 === 0) this.log('Tedee-Bridge nicht erreichbar – ' + e.message, 'warn');
            await this.setze(this.T + '.bridge.isConnected', false, { type: 'boolean', role: 'indicator.reachable', name: 'Bridge erreichbar' });
        }
    }
    async bridgeInfo() {
        try {
            const b = await this.bridge('GET', '/bridge');
            if (!b) return;
            await this.setze(this.T + '.bridge.name', String(b.name || ''), { type: 'string', role: 'text', name: 'Name' });
            await this.setze(this.T + '.bridge.version', String(b.version || ''), { type: 'string', role: 'text', name: 'Firmware' });
            await this.setze(this.T + '.bridge.ssid', String(b.ssid || ''), { type: 'string', role: 'text', name: 'WLAN' });
            if (b.isConnected != null) await this.setze(this.T + '.bridge.cloud', !!b.isConnected, { type: 'boolean', role: 'indicator', name: 'Cloud verbunden' });
        } catch (e) { /* unwichtig */ }
    }
    eigeneIp() {
        if (this.c.meineIp) return this.c.meineIp;
        const netz = this.c.ip.split('.').slice(0, 3).join('.') + '.';
        for (const l of Object.values(os.networkInterfaces())) for (const a of l || []) if (a.family === 'IPv4' && !a.internal && a.address.startsWith(netz)) return a.address;
        return '';
    }
    async ereignis(e) {
        if (!e || !e.event) return;
        const d = e.data || {};
        await this.setze(this.T + '.bridge.lastEvent', e.event + ' ' + new Date().toLocaleTimeString('de-DE'), { type: 'string', role: 'text', name: 'Letzte Meldung der Bridge' });
        switch (e.event) {
            case 'lock-status-changed': await this.schlossSchreiben({ id: d.deviceId, state: d.state, jammed: d.jammed, doorState: d.doorState }); break;
            case 'device-battery-level-changed': await this.schlossSchreiben({ id: d.deviceId, batteryLevel: d.batteryLevel }); break;
            case 'device-battery-start-charging': await this.schlossSchreiben({ id: d.deviceId, isCharging: true }); break;
            case 'device-battery-stop-charging': case 'device-battery-fully-charged': await this.schlossSchreiben({ id: d.deviceId, isCharging: false }); break;
            case 'device-connection-changed': await this.schlossSchreiben({ id: d.deviceId, isConnected: d.isConnected }); break;
            case 'device-settings-changed': this.abfragen(); break;
            case 'backend-connection-changed': await this.setze(this.T + '.bridge.cloud', !!d.isConnected, { type: 'boolean', role: 'indicator', name: 'Cloud verbunden' }); break;
        }
    }
    hookUrl() { return `http://${this.eigeneIp()}:${this.c.hookPort}/tedee-adapter`; }
    async webhookStarten() {
        const ip = this.eigeneIp();
        if (!ip) { this.log('eigene IP nicht erkannt – bitte im Admin „ioBroker-Adresse“ eintragen. Es wird nur abgefragt.', 'warn'); return; }
        this.server = http.createServer((req, res) => {
            let body = '';
            req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
            req.on('end', () => { res.writeHead(204); res.end(); try { this.ereignis(JSON.parse(body)); } catch (e) { /* ignorieren */ } });
        });
        await new Promise(ok => { this.server.once('error', e => { this.log(`Webhook-Port ${this.c.hookPort} nicht nutzbar – ${e.message} (es wird nur abgefragt)`, 'warn'); this.server = null; ok(); }); this.server.listen(this.c.hookPort, ok); });
        if (!this.server) return;
        try {
            const url = this.hookUrl();
            for (const cb of await this.bridge('GET', '/callback') || []) if (cb && String(cb.url || '').includes('/tedee-adapter')) await this.bridge('DELETE', '/callback/' + cb.id);
            await this.bridge('POST', '/callback', { url, method: 'POST', headers: [] });
            await this.setze(this.T + '.bridge.webhook', url, { type: 'string', role: 'text', name: 'Webhook-Adresse' });
            this.log('Echtzeit-Meldungen der Tedee-Bridge aktiv → ' + url);
        } catch (e) { this.log('Webhook-Anmeldung fehlgeschlagen – ' + e.message + ' (es wird weiter abgefragt)', 'warn'); }
    }

    // ---------- Tedee-Cloud: wer hat wie geöffnet ----------
    holen(elements) {
        const path = `/api/v37/my/deviceactivity?deviceId=${this.c.deviceId}&elements=${elements}`;
        const u = this.c.api ? new URL(this.c.api) : null, mod = u && u.protocol === 'http:' ? http : https;
        return new Promise((ok, fehler) => {
            const req = mod.get({ host: u ? u.hostname : 'api.tedee.com', port: u ? u.port : 443, path,
                headers: { accept: 'application/json', Authorization: 'PersonalKey ' + this.c.key }, timeout: 15000 }, res => {
                let d = ''; res.on('data', c => d += c);
                res.on('end', () => {
                    if (res.statusCode === 401 || res.statusCode === 403) return fehler(new Error('Schlüssel ungültig oder ohne Berechtigung "DeviceActivity" (' + res.statusCode + ')'));
                    if (res.statusCode !== 200) return fehler(new Error('HTTP ' + res.statusCode + ' ' + d.slice(0, 120)));
                    try { const j = JSON.parse(d); ok(Array.isArray(j.result) ? j.result : []); } catch (e) { fehler(e); }
                });
            });
            req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
            req.on('error', fehler);
        });
    }
    vorname(u) { const n = String(u || '').split(/[\s@._]/)[0].replace(/^./, c => c.toUpperCase()); return this.c.namen[n] || n; }
    async aktivitaet() {
        if (!this.c.key || !this.c.deviceId) return false;
        const P = this.T + '.Aktivitaet', zeit = s => { const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z'); return isNaN(t) ? 0 : t; };
        let liste;
        try { liste = await this.holen(30); if (this.aktFehler) this.log('Tedee-Aktivität: Abruf klappt wieder'); this.aktFehler = ''; }
        catch (e) { if (e.message !== this.aktFehler) this.log('Tedee-Aktivität: ' + e.message, 'warn'); this.aktFehler = e.message; return false; }
        await this.setze(P + '.Roh', JSON.stringify(liste.slice(0, 10).map(x => ({ id: x.id, event: x.event, source: x.source, user: x.username, date: x.date }))), { type: 'string', role: 'json', name: 'Rohdaten der Cloud (Fehlersuche)' });
        liste.filter(x => !EVENTS[x.event] && !this.gemeldet.has(x.event)).forEach(x => {
            this.gemeldet.add(x.event);
            this.log(`Tedee-Aktivität: unbekanntes Ereignis ${x.event} (source ${x.source}) von ${x.username || '–'} am ${new Date(zeit(x.date)).toLocaleString('de-DE')} – bitte mit der Tedee-App vergleichen`, 'warn');
        });
        const ev = liste.map(x => { const d = EVENTS[x.event] || ['Schloss-Ereignis ' + x.event, false]; return { id: x.id, t: zeit(x.date), e: x.event, p: this.vorname(x.username), txt: d[0], auf: d[1] }; })
            .filter(x => x.t).sort((a, b) => b.t - a.t);
        if (!ev.length) return false;
        await this.setze(P + '.Liste', JSON.stringify(ev.slice(0, 30).map(({ t, e, p, txt, auf }) => ({ t, e, p, txt, auf }))), { type: 'string', role: 'json', name: 'Letzte Ereignisse (JSON)' });
        const neu = ev[0];
        if (neu.id === this.letzteAkt) return false;
        const erstesMal = !this.letzteAkt; this.letzteAkt = neu.id;
        await this.setze(P + '.Letzte', neu.txt + (neu.p ? ' von ' + neu.p : ''), { type: 'string', role: 'text', name: 'Letzte Schloss-Aktivität' });
        await this.setze(P + '.Letzte_Zeit', neu.t, { type: 'number', role: 'value.time', name: 'Zeitpunkt' });
        await this.setze(P + '.Letzte_Person', neu.p, { type: 'string', role: 'text', name: 'Person' });
        const auf = ev.find(x => x.auf);
        if (auf && !UEBER_IOBROKER.includes(auf.e)) {
            const bisher = Number(this.val(this.D + '.Geöffnet_um')) || 0;
            if (auf.t > bisher - 3 * 60000) {
                const txt = 'zuletzt ' + (/^Türfalle/.test(auf.txt) ? 'geöffnet – ' + auf.txt.replace(/^Türfalle /, 'Falle ') : auf.txt.replace(/entsperrt|aufgesperrt/, 'geöffnet')) + (auf.p ? ' von ' + auf.p : '');
                if (this.val(this.D + '.Geöffnet_von') !== txt) {
                    await this.geoeffnetMerken(null, txt, auf.t, false);
                    if (!erstesMal) this.log('Haustür: ' + txt);
                }
            }
        }
        return true;
    }

    // ---------- Doorbird / „zuletzt geöffnet“ ----------
    async geoeffnetMerken(idx, text, t, doorbird) {
        if (idx != null) await this.setze(this.D + '.Status', idx, { type: 'number', role: 'value', name: 'Status Türöffner' });
        await this.setze(this.D + '.Geöffnet_um', t || Date.now(), { type: 'number', role: 'value.time', name: 'Haustür zuletzt geöffnet um' });
        await this.setze(this.D + '.Geöffnet_von', text, { type: 'string', role: 'text', name: 'Haustür zuletzt geöffnet von' });
        if (doorbird) {
            let v = []; try { v = JSON.parse(this.val(this.D + '.Verlauf') || '[]'); } catch (e) { v = []; }
            if (!Array.isArray(v)) v = [];
            v.unshift({ t: Date.now(), txt: text.replace(/^zuletzt geöffnet /, '') });
            await this.setze(this.D + '.Verlauf', JSON.stringify(v.slice(0, 60)), { type: 'string', role: 'json', name: 'Haustür-Verlauf Doorbird' });
        }
    }
    doorbirdZutritt(z) {
        this.letzterDoorbird = Date.now();
        if (this.c.fallePerDoorbird) {
            if (this.probe) this.log(`Probe: ${z.text} → würde die Falle ziehen`);
            else if (this.c.deviceId) this.aktion(this.c.deviceId, 'pull');
        }
        this.geoeffnetMerken(Number(z.nr) || 0, z.text, Date.now(), true);
        if (!this.probe) this.log(`Doorbird-Zutritt: ${z.text} → Schloss wird geöffnet`);
        if (!this.probe) {   // Fingerabdruck-Datenpunkt nach 3 s zurücksetzen (im Probebetrieb macht das noch das Script)
            clearTimeout(this.resetTimer[z.dp]);
            this.resetTimer[z.dp] = this.nachher(() => this.a.setForeignStateAsync(z.dp, false, true).catch(() => {}), 3000);
        }
    }

    // ---------- Schloss hat sich bewegt ----------
    schlossGeaendert(id, neu, alt) {
        if (id !== this.c.deviceId || alt == null) return;   // erster Wert nach dem Start ist keine Bewegung
        // Aktivität aus der Cloud holen (braucht ein paar Sekunden)
        this.aktWarte.forEach(clearTimeout);
        this.aktWarte = [5, 15, 40, 90].map(s => this.nachher(() => this.aktivitaet().catch(() => {}), s * 1000));
        // ohne Doorbird geöffnet (App, Schlüssel, Knopf)?
        const geoeffnet = neu === 7 || neu === 8 || (neu === 2 && ![2, 7, 8].includes(alt));
        if (geoeffnet && Date.now() - this.letzterDoorbird > 60000) {
            this.letzterDoorbird = Date.now();
            this.geoeffnetMerken(0, 'zuletzt geöffnet per App oder Schlüssel', Date.now(), false);
            this.log('Haustür ohne Doorbird geöffnet (App/Schlüssel)');
        }
        // Licht: Öffnen = 7/8 oder 2 aus 3/4/6
        const oeffnen = neu === 7 || neu === 8 || (neu === 2 && [3, 4, 6].includes(alt));
        if (oeffnen && Date.now() - this.letztesOeffnen > 10000) { this.letztesOeffnen = Date.now(); this.tuerAuf(alt, neu); }
        else if (!oeffnen) this.lichter().forEach(l => { if (l.bwm && this.val(l.bwm) !== true && !this.licht[l.name].manuell) this.nachlauf(l, 'Schloss'); });
    }

    // ---------- Licht ----------
    lichter() { return this.c.lichter; }
    dunkel(mitLux) {
        const nacht = this.c.nacht ? this.val(this.c.nacht) === true : false;
        const lux = this.c.lux ? parseInt(this.val(this.c.lux), 10) : NaN;
        const s = this.pos ? sonne(new Date(), this.pos.lat, this.pos.lon) : null, t = Date.now(), m = this.c.daemmerung * 60000;
        const daemmerung = !!s && (t > s.unter.getTime() - m || t < s.auf.getTime() + m);
        return { ja: nacht || (mitLux && !isNaN(lux) && lux < this.c.luxGrenze) || daemmerung, nacht, lux, daemmerung };
    }
    tuerAuf(alt, neu) {
        const tl = this.lichter().filter(l => l.tuer);
        if (!tl.length) return;
        const an = tl.filter(l => this.dunkel(l.lux).ja), d = this.dunkel(true);
        this.log(`Haustür geöffnet (Schloss ${alt == null ? '?' : alt} → ${neu}, Nachtcheck ${d.nacht}, ${isNaN(d.lux) ? '?' : d.lux} lx${d.daemmerung ? ', Dämmerung' : ''}) – ` +
            (an.length ? (this.probe ? 'Probe: würde einschalten: ' : 'an: ') + an.map(l => l.name).join(', ') : 'Licht bleibt aus (hell)'));
        if (this.probe) return;
        an.forEach(l => {
            if (this.licht[l.name].manuell) return;
            this.ein(l, 'Haustür');
            if (!l.bwm) this.nachlauf(l, 'Haustür');   // Außenlicht: nach der Nachlaufzeit wieder aus
        });
    }
    ein(l, quelle) {
        const z = this.licht[l.name];
        if (z.timer) { clearTimeout(z.timer); z.timer = null; }
        if (this.val(l.licht) === true) return;
        if (this.probe) { this.log(`Probe: ${l.name} würde einschalten (${quelle})`, 'debug'); return; }
        this.log(`${l.name} (${quelle}): Licht an`);
        z.block = Date.now(); this.schalte(l.licht, true);
    }
    nachlauf(l, quelle) {
        const z = this.licht[l.name];
        if (z.timer) clearTimeout(z.timer);
        z.timer = this.nachher(() => {
            z.timer = null;
            if (this.val(l.licht) !== true) return;
            if (this.probe) return;
            this.log(`${l.name}: Nachlauf (${l.nachlauf / 1000} s, ${quelle}) abgelaufen – Licht aus`);
            z.block = Date.now(); z.manuell = false; this.schalte(l.licht, false);
        }, l.nachlauf);
    }

    // ---------- Probebetrieb: mit den Scripts vergleichen ----------
    vergleichen() {
        const paare = [];
        for (const id of Object.keys(this.schloesser)) paare.push(['Schloss', `${this.T}.${id}.state`, `${this.liveT}.${id}.state`]);
        paare.push(['Zuletzt geöffnet', this.D + '.Geöffnet_von', this.liveD + '.Geöffnet_von']);
        const jetzt = Date.now(), offen = [];
        for (const [name, a, b] of paare) {
            const va = this.val(a), vb = this.val(b);
            if (vb == null) continue;
            const gleich = String(va) === String(vb);
            const v = this.vergleich[name];
            if (!gleich && !v) this.vergleich[name] = { seit: jetzt, gemeldet: false };
            else if (gleich && v) { if (v.gemeldet) this.log(`Vergleich ${name}: wieder gleich (${vb})`); delete this.vergleich[name]; }
            const w = this.vergleich[name];
            if (w && !w.gemeldet && jetzt - w.seit > 120000) { w.gemeldet = true; this.log(`Vergleich ${name}: Adapter „${va}“, Script „${vb}“ – seit ${new Date(w.seit).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`); }
            if (w && w.gemeldet) offen.push(name);
        }
        this.setze(`${this.a.namespace}.probe.Vergleich`, offen.length ? 'abweichend: ' + offen.join(', ') : 'gleich', { type: 'string', role: 'text', name: 'Vergleich mit den bisherigen Scripts' });
    }

    // ---------- Start / Stopp ----------
    async start() {
        const C = this.c;
        if (!C.ip || !C.token) { this.log('bitte im Admin unter „Haustür“ Adresse und Token der Tedee-Bridge eintragen', 'error'); return false; }
        const sys = await this.a.getForeignObjectAsync('system.config').catch(() => null);
        const lat = sys && sys.common && parseFloat(sys.common.latitude), lon = sys && sys.common && parseFloat(sys.common.longitude);
        this.pos = isNaN(lat) || isNaN(lon) ? null : { lat, lon };
        if (!this.pos) this.log('kein Standort in den ioBroker-Systemeinstellungen – Dämmerung wird nicht berücksichtigt', 'warn');
        await this.abo(this.T + '.*'); await this.abo(this.D + '.*');
        if (this.probe) { await this.abo(this.liveT + '.*'); await this.abo(this.liveD + '.*'); }
        await this.abfragen();
        await this.bridgeInfo();
        await this.webhookStarten();
        this.iv = [setInterval(() => this.abfragen(), C.abfrage * 1000), setInterval(() => this.aktivitaet().catch(() => {}), C.aktMin * 60000),
            setInterval(() => this.bridgeInfo(), 24 * 3600e3)];
        if (this.probe) this.iv.push(setInterval(() => this.vergleichen(), 30000));
        if (C.key) await this.aktivitaet().catch(() => {}); else this.log('kein Tedee-Schlüssel (Personal Access Key) – „wer hat geöffnet“ aus der Cloud ist aus');
        // Doorbird
        for (const z of C.zutritte) { await this.abo(z.dp); this.on(z.dp, o => { if (o.state.val === true) this.doorbirdZutritt(z); }); }
        // Licht
        if (C.lux) await this.abo(C.lux);
        if (C.nacht) await this.abo(C.nacht);
        for (const l of C.lichter) {
            this.licht[l.name] = { manuell: false, timer: null, block: 0 };
            await this.abo(l.licht);
            this.on(l.licht, o => {   // Handschalter-Schutz
                const z = this.licht[l.name];
                if (this.probe) return;   // im Probebetrieb schaltet noch das Script
                if (Date.now() - z.block < 1500 || (o.oldState && o.oldState.val === o.state.val)) return;
                z.manuell = o.state.val === true;
                if (z.timer) { clearTimeout(z.timer); z.timer = null; }
                this.log(`${l.name}: ${z.manuell ? 'von Hand eingeschaltet – Automatik pausiert' : 'ausgeschaltet – Automatik wieder frei'}`);
            });
            if (l.bwm) {
                await this.abo(l.bwm);
                this.on(l.bwm, o => {
                    if ((o.oldState && o.oldState.val === o.state.val) || this.licht[l.name].manuell || this.probe) return;
                    if (o.state.val === true) { if (this.dunkel(l.lux).ja) this.ein(l, 'Bewegung'); } else this.nachlauf(l, 'Bewegung');
                });
            }
        }
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schaltet nichts, schreibt nach ' + this.T + ' / ' + this.D + ')' : ''} · Schloss ${Object.values(this.schloesser).join(', ') || '–'} · ${C.zutritte.length} Doorbird-Zutritte · Licht: ${C.lichter.map(l => l.name).join(', ') || '–'}`);
        return true;
    }
    async stop() {
        this.gestoppt = true;
        (this.iv || []).forEach(clearInterval); this.timer.forEach(clearTimeout); this.aktWarte.forEach(clearTimeout);
        Object.values(this.licht).forEach(z => z.timer && clearTimeout(z.timer));
        for (const m of this.muster) try { this.a.unsubscribeForeignStates(m); } catch (e) { /* egal */ }
        this.muster = [];
        if (this.server) { this.server.close(); this.server = null;
            try { for (const cb of await this.bridge('GET', '/callback') || []) if (String(cb.url || '').includes('/tedee-adapter')) await this.bridge('DELETE', '/callback/' + cb.id); } catch (e) { /* egal */ } }
    }
}

/** Einstellungen aus den bisherigen Scripts lesen (Knopf im Admin) */
async function ausScriptenLesen(adapter) {
    const objs = await adapter.getForeignObjectsAsync('script.js.*', 'script') || {};
    const alle = Object.values(objs).filter(o => o && o.common && o.common.source);
    const finde = re => alle.filter(o => re.test(o.common.source)).sort((a, b) => (b.common.enabled ? 1 : 0) - (a.common.enabled ? 1 : 0))[0];
    const s = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const z = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(-?[\\d.]+)`).exec(src); return m ? Number(m[1]) : undefined; };
    const n = {}, gefunden = [];
    const set = (k, v) => { if (v !== undefined && v !== '') n[k] = v; };
    const td = finde(/BRIDGE_IP/), ta = finde(/PERSONAL_KEY/), sd = finde(/DOORBIRD_MAPPING/), lg = finde(/bwmRaum1/), la = finde(/tedeeTimeout/);
    if (td) { const q = td.common.source; gefunden.push(td.common.name);
        set('tedeeIp', s(q, 'BRIDGE_IP')); const t = s(q, 'TOKEN'); if (t && !t.startsWith('DEIN_')) n.tedeeToken = t;
        const v = /const\s+VERSCHLUESSELT\s*=\s*(true|false)/.exec(q); if (v) n.tedeeVerschluesselt = v[1] === 'true';
        set('iobrokerIp', s(q, 'IOBROKER_IP')); set('tedeeAbfrageSek', z(q, 'ABFRAGE_SEK'));
        const p = /const\s+P\s*=\s*'([^']+)'/.exec(q); if (p) n.tedeePrefix = p[1]; }
    if (ta) { const q = ta.common.source; gefunden.push(ta.common.name);
        const k = s(q, 'PERSONAL_KEY'); if (k && !k.startsWith('DEIN_')) n.tedeeKey = k;
        set('tedeeDeviceId', z(q, 'DEVICE_ID')); set('aktivitaetMin', z(q, 'ABFRAGE_MIN'));
        const nm = /const\s+NAMEN\s*=\s*\{([^}]*)\}/.exec(q);
        if (nm) n.tedeeNamen = (nm[1].match(/(\w+)\s*:\s*'([^']*)'/g) || []).map(x => x.replace(/\s*:\s*'([^']*)'/, '=$1')).join(', '); }
    if (sd) { const q = sd.common.source; gefunden.push(sd.common.name);
        n.doorbirdZutritte = [...q.matchAll(/'([^']+)'\s*:\s*\{\s*idx:\s*(\d+),\s*text:\s*'([^']*)'/g)].map(m => ({ dp: m[1], nr: Number(m[2]), text: m[3] }));
        const d = /ID_DB_OPENED_BY\s*=\s*'([^']+)\.Geöffnet_von'/.exec(q); if (d) n.doorbirdPrefix = d[1]; }
    const lichter = [];
    if (lg) { const q = lg.common.source; gefunden.push(lg.common.name);
        set('luxDp', s(q, 'luxId')); set('nachtDp', s(q, 'nachtcheckId'));
        const g = /luxId\)\.val,\s*10\)\s*<\s*(\d+)/.exec(q); if (g) n.luxGrenze = Number(g[1]);
        for (const r of [1, 2]) {
            const nm = new RegExp(`RAUM ${r} \\(([^)]+)\\)`).exec(q);
            const licht = s(q, 'lichtRaum' + r); if (!licht) continue;
            lichter.push({ name: nm ? nm[1] : 'Raum ' + r, licht, bwm: s(q, 'bwmRaum' + r) || '', nachlaufSek: Math.round((z(q, 'zeitRaum' + r) || 90000) / 1000), tuer: true, lux: true });
        } }
    if (la) { const q = la.common.source; gefunden.push(la.common.name);
        const l = /setState\('([^']+)',\s*true\)/.exec(q), t = /\},\s*(\d{4,})\);/.exec(q);
        if (l) lichter.push({ name: 'Außenlicht Haustür', licht: l[1], bwm: '', nachlaufSek: t ? Math.round(Number(t[1]) / 1000) : 120, tuer: true, lux: false });
        const v = /DUNKEL_VOR_MIN\s*=\s*(\d+)/.exec(q); if (v) n.daemmerungMin = Number(v[1]); }
    if (lichter.length) n.lichter = lichter;
    if (!gefunden.length) throw new Error('Keine passenden Scripts gefunden (Tedee_Direkt, Tedee_Aktivitaet, Status_Tueroeffner, Lichtschaltung …).');
    return { native: n, scripts: gefunden, laufend: [td, ta, sd, lg, la].filter(o => o && o.common.enabled).map(o => o.common.name),
        ohne: [!n.tedeeToken && 'Tedee-Token', !n.tedeeKey && 'Tedee-Schlüssel'].filter(Boolean) };
}

module.exports = { Haustuer, ausScriptenLesen, sonne };
