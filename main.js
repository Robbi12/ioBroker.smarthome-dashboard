'use strict';
/*
 * ioBroker.smarthome-dashboard
 *
 * Schritt 1:
 *  - liefert das Dashboard aus (Ordner www/ → http://<ip>:<web-port>/smarthome-dashboard/index.html)
 *  - hält die Dashboard-Konfiguration in ioBroker (smarthome-dashboard.0.dashboard.config)
 *  - übernimmt sie beim ersten Start aus der bisherigen smarthome.html (Dateien → 0_userdata.0)
 * Schritt 2:
 *  - Anwesenheit (lib/anwesenheit.js) – UniFi, Fritzbox, radar2, tado, Haustür; mit Probebetrieb
 * Schritt 3:
 *  - Haustür (lib/haustuer.js) – Tedee-Bridge + Cloud-Aktivität, Doorbird-Zutritt, Gang-/Vorhaus- und Außenlicht; mit Probebetrieb
 * Schritt 4a:
 *  - TV-Programm (lib/tv.js) und Heizung Sommer/Winter (lib/heizung.js)
 * Schritt 4b:
 *  - Warmwasser (Boost, Legionellenschutz) und Zirkulation (lib/warmwasser.js, lib/zirkulation.js)
 * Schritt 4c:
 *  - Tavascan-Ladesteuerung über evcc (lib/tavascan.js)
 * Schritt 6a:
 *  - Datenlieferanten: Solar-Prognose, Energie-Tagesbilanz, Abregelung, Pollenflug, Kaminofen-Verlauf (lib/daten.js)
 * Schritt 6b:
 *  - Fritzbox: WLAN/Gast-WLAN/AB schalten, externe IP, Anruflisten, Gast-WLAN-Passwort (lib/fritz.js)
 * Schritt 6c:
 *  - Sonos: Lautsprecher, Gruppen, Favoriten, Ein/Aus-Knopf, Lautstärke-Regel mit Alexa (lib/sonos.js)
 * Schritt 6d:
 *  - Tavascan-Statistik: Ladesession, Monat, gesamt, Reichweite, Ersparnis (lib/tavascan_statistik.js)
 */
const utils = require('@iobroker/adapter-core');
const { Anwesenheit, ausScriptLesen } = require('./lib/anwesenheit');
const { Haustuer, ausScriptenLesen } = require('./lib/haustuer');
const { TvProgramm, tvAusScript, STANDARD_SENDER } = require('./lib/tv');
const { SommerWinter, heizungAusScript } = require('./lib/heizung');
const { Warmwasser, warmwasserAusScript } = require('./lib/warmwasser');
const { Zirkulation, zirkulationAusScript } = require('./lib/zirkulation');
const { WomoWaechter } = require('./lib/womowaechter');
const { WomoFahrzeug } = require('./lib/womofahrzeug');
const { Systemzustand } = require('./lib/systemzustand');
const { Tavascan, tavascanAusScript } = require('./lib/tavascan');
const { SolarPrognose, EnergieBilanz, Abregelung, Pollen, Kaminofen, datenAusScripten } = require('./lib/daten');
const { Fritzbox, fritzAusScript } = require('./lib/fritz');
const { Sonos, sonosAusScript } = require('./lib/sonos');
const { TavascanStatistik, statistikAusScript } = require('./lib/tavascan_statistik');
const { Haushalt, haushaltAusScripten } = require('./lib/haushalt');
const { Zaehler, zaehlerAusScripten } = require('./lib/zaehler');
const { Sicherung } = require('./lib/sicherung');
const { Kaminschutz, kschutzAusScript } = require('./lib/kaminschutz');
const { Ganglicht, ganglichtAusScript } = require('./lib/ganglicht');
const { Fensterheizung, fensterheizungAusScripten } = require('./lib/fensterheizung');
const { Eingang, eingangAusScripten } = require('./lib/eingang');
const { Wandtablet, wandtabletAusScripten } = require('./lib/wandtablet');
const { Rollos, rollosAusScripten } = require('./lib/rollos');
const { Licht, lichtAusScripten } = require('./lib/licht');
const { Waechter, waechterAusScript } = require('./lib/waechter');

class SmarthomeDashboard extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'smarthome-dashboard' });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    async onReady() {
        // Protokollstufe einmalig auf „error“ (danach frei änderbar). Das Ändern des Instanz-Objekts startet den Adapter einmal neu.
        // Merker als eigener Datenpunkt: native._logStufeGesetzt ging beim Speichern der Einstellungen verloren → bei jedem Speichern wieder „error“ + Extra-Neustart
        await this.setObjectNotExistsAsync('info.logStufeGesetzt', { type: 'state', common: { role: 'indicator', name: 'Protokollstufe wurde einmalig auf „error“ gestellt', type: 'boolean', read: true, write: false, def: false }, native: {} });
        const lsg = await this.getStateAsync('info.logStufeGesetzt').catch(() => null);
        if (this.config._logStufeGesetzt && !(lsg && lsg.val)) await this.setStateAsync('info.logStufeGesetzt', true, true);   // ältere Installation: schon erledigt
        else if (!(lsg && lsg.val)) {
            this.log.info('Protokollstufe wird einmalig auf „error“ gestellt – der Adapter startet dafür einmal neu');
            await this.setStateAsync('info.logStufeGesetzt', true, true);
            await this.extendForeignObjectAsync('system.adapter.' + this.namespace, { common: { loglevel: 'error' }, native: { _logStufeGesetzt: true } });
            return;
        }
        await this.setStateAsync('info.connection', true, true);
        this.subscribeStates('dashboard.importieren');
        // Gerät getauscht (z. B. neuer Zigbee-Sensor): „alte Adresse → neue Adresse“ eintragen – ersetzt sie im Dashboard, Grundriss und in den Adapter-Einstellungen
        await this.setObjectNotExistsAsync('dashboard.geraetTauschen', { type: 'state', common: { role: 'text', name: 'Gerät getauscht: „alt → neu“ eintragen (z. B. 0x00158d0001111111 → 0x00158d0002222222)', type: 'string', read: true, write: true, def: '' }, native: {} });
        this.subscribeStates('dashboard.geraetTauschen');
        // PIN für den Bearbeiten-Modus (Prüfsumme, leer = keine PIN) – zum Zurücksetzen den Wert leeren
        await this.setObjectNotExistsAsync('dashboard.pin', { type: 'state', common: { role: 'text', name: 'PIN für den Bearbeiten-Modus (Prüfsumme, leer = keine PIN)', type: 'string', read: true, write: true, def: '' }, native: {} });

        // Grundriss (privat, nur in ioBroker): JSON hier eintragen → Reiter „Grundriss“ erscheint im Dashboard
        await this.setObjectNotExistsAsync('dashboard.grundriss', { type: 'state', common: { role: 'json', name: 'Grundriss fürs Dashboard (JSON, leer = kein Reiter)', type: 'string', read: true, write: true, def: '' }, native: {} });
        this.subscribeStates('dashboard.grundriss');
        this.sicherung = new Sicherung(this);
        await this.sicherung.start().catch(e => this.log.warn('Sicherung: ' + e.message));
        this.subscribeStates('dashboard.sicherung.vorher');

        const cfg = await this.getStateAsync('dashboard.config');
        if (!cfg || !cfg.val || cfg.val === '{}') {
            this.log.info('Noch keine Dashboard-Konfiguration – übernehme sie aus ' + this.config.importFile);
            try { await this.importieren(this.config.importFile); }
            catch (e) { this.log.warn('Import nicht möglich: ' + e.message + ' – im Admin unter „Allgemein“ die Datei prüfen und „Konfiguration jetzt importieren“ drücken.'); }
        }
        await this.grundrissEinbauen().catch(e => this.log.warn('Grundriss: ' + e.message));
        const port = this.config.webPort || 8082;
        this.log.info(`Dashboard: http://<ioBroker-IP>:${port}/smarthome-dashboard/index.html`);
        await this.anwesenheitStarten();
        await this.haustuerStarten();
        this.module = [];
        await this.modulStarten('tvAktiv', 'TV-Programm', () => new TvProgramm(this, this.config));
        await this.modulStarten('heizAktiv', 'Sommer/Winter', () => new SommerWinter(this, this.config));
        const zirk = await this.modulStarten('zirkAktiv', 'Zirkulation', () => new Zirkulation(this, this.config));
        const ww = await this.modulStarten('wwAktiv', 'Warmwasser', () => new Warmwasser(this, this.config));
        if (ww && zirk && !ww.probe && !zirk.probe) ww.zirkModul = zirk;   // Legionellenschutz spült direkt über die Zirkulation
        await this.modulStarten('tavAktiv', 'Tavascan', () => new Tavascan(this, this.config));
        await this.modulStarten('womoAktiv', 'Wohnmobil-Wächter', () => new WomoWaechter(this, this.config));
        await this.modulStarten('womoFzAktiv', 'Wohnmobil-Fahrzeug', () => new WomoFahrzeug(this, this.config));
        // Dunstabzug: Leistung je Stufe/Licht fürs Dashboard (Reiter Kaminofen)
        try { const n = v => { const x = Number(v); return x > 0 ? x : null; }, c = this.config;
            await this.setObjectNotExistsAsync('dashboard.dunstabzug', { type: 'state', common: { name: 'Dunstabzug: Leistung je Stufe (aus den Einstellungen)', type: 'string', role: 'json', read: true, write: false }, native: {} });
            await this.setStateAsync('dashboard.dunstabzug', JSON.stringify({ stufen: [n(c.dunstS1), n(c.dunstS2), n(c.dunstS3), n(c.dunstBooster)], licht: n(c.dunstLicht) }), true);
        } catch (e) { this.log.warn('Dunstabzug-Werte: ' + e.message); }
        if (this.config.sysAktiv !== false) { try { const m = new Systemzustand(this, this.config); this.module.push(m); await m.start(); } catch (e) { this.log.error('Systemzustand: ' + e.message); } }   // Standard: an
        const solar = await this.modulStarten('solarAktiv', 'Solar-Prognose', () => new SolarPrognose(this, this.config));
        await this.modulStarten('energieAktiv', 'Energie-Tagesbilanz', () => new EnergieBilanz(this, this.config));
        await this.modulStarten('abregAktiv', 'Abregelung', () => new Abregelung(this, this.config, solar));
        await this.modulStarten('pollenAktiv', 'Pollenflug', () => new Pollen(this, this.config));
        await this.modulStarten('kaminAktiv', 'Kaminofen-Verlauf', () => new Kaminofen(this, this.config));
        await this.modulStarten('fritzAktiv', 'Fritzbox', () => new Fritzbox(this, this.config));
        await this.modulStarten('sonosAktiv', 'Sonos', () => new Sonos(this, this.config));
        await this.modulStarten('statAktiv', 'Tavascan-Statistik', () => new TavascanStatistik(this, this.config));
        await this.modulStarten('haushaltAktiv', 'Haushaltsgeräte', () => new Haushalt(this, this.config));
        await this.modulStarten('zaehlerAktiv', 'Zähler', () => new Zaehler(this, this.config));
        await this.modulStarten('kschutzAktiv', 'Kaminofen-Schutz', () => new Kaminschutz(this, this.config));
        await this.modulStarten('glAktiv', 'Gang-Licht', () => new Ganglicht(this, this.config));
        await this.modulStarten('fhAktiv', 'Fenster & Heizung', () => new Fensterheizung(this, this.config));
        await this.modulStarten('egAktiv', 'Eingang & Nacht', () => new Eingang(this, this.config));
        await this.modulStarten('wtAktiv', 'Wandtablet', () => new Wandtablet(this, this.config));
        await this.modulStarten('roAktiv', 'Rollos & Markise', () => new Rollos(this, this.config));
        await this.modulStarten('liAktiv', 'Licht & Taster', () => new Licht(this, this.config));
        await this.modulStarten('awAktiv', 'Adapter-Wächter', () => new Waechter(this, this.config));
    }

    /** kleine Funktion starten, wenn im Admin eingeschaltet */
    async modulStarten(schalter, name, neu) {
        if (!this.config[schalter]) { this.log.info(`${name}: im Admin nicht eingeschaltet – das bisherige Script bleibt zuständig`); return; }
        try { const m = neu(); this.module.push(m); if (await m.start()) return m; this.module = this.module.filter(x => x !== m); await m.stop(); }
        catch (e) { this.log.error(`${name}: Start fehlgeschlagen – ${e.message}`); }
        return null;
    }

    /** Scripts im javascript-Adapter suchen: das erste (laufende bevorzugt), dessen Text zum Muster passt */
    async scriptSuchen(re) {
        const objs = await this.getForeignObjectsAsync('script.js.*', 'script') || {};
        return Object.values(objs).filter(o => o && o.common && re.test(o.common.source || ''))
            .sort((a, b) => (b.common.enabled ? 1 : 0) - (a.common.enabled ? 1 : 0))[0] || null;
    }

    async haustuerStarten() {
        if (!this.config.haustuerAktiv) { this.log.info('Haustür: im Admin nicht eingeschaltet – die bisherigen Scripts bleiben zuständig'); return; }
        try {
            this.tuer = new Haustuer(this, this.config);
            if (!(await this.tuer.start())) { await this.tuer.stop(); this.tuer = null; return; }
            if (this.config.haustuerProbe === false) {
                const r = await ausScriptenLesen(this).catch(() => null);
                if (r && r.laufend.length) this.log.warn('Haustür: diese Scripts laufen noch – bitte im Javascript-Adapter stoppen, sonst schalten beide: ' + r.laufend.join(', '));
            }
        } catch (e) { this.log.error('Haustür: Start fehlgeschlagen – ' + e.message); }
    }

    async anwesenheitStarten() {
        if (!this.config.anwAktiv) { this.log.info('Anwesenheit: im Admin nicht eingeschaltet – das bisherige Script bleibt zuständig'); return; }
        try {
            this.anw = new Anwesenheit(this, this.config);
            const ok = await this.anw.start();
            if (!ok) { this.anw.stop(); this.anw = null; return; }
            if (this.config.anwProbe === false) {
                // Echtbetrieb: läuft das alte Script noch, schreiben beide in dieselben Datenpunkte
                const alt = await ausScriptLesen(this).catch(() => null);
                if (alt && alt.enabled) this.log.warn(`Anwesenheit: das Script „${alt.name}“ läuft noch – bitte im Javascript-Adapter stoppen, sonst schreiben beide in ${this.config.anwZiel || '0_userdata.0.Anwesenheit'}`);
            }
        } catch (e) { this.log.error('Anwesenheit: Start fehlgeschlagen – ' + e.message); }
    }

    /** Konfiguration aus einer bisherigen smarthome.html übernehmen. datei = "0_userdata.0/smarthome.html" */
    async importieren(datei) {
        datei = String(datei || '').trim().replace(/^\/+/, '');
        const i = datei.indexOf('/');
        if (i < 1) throw new Error(`Dateiangabe „${datei}“ – erwartet z. B. 0_userdata.0/smarthome.html`);
        const meta = datei.slice(0, i), pfad = datei.slice(i + 1);
        const res = await this.readFileAsync(meta, pfad);
        const html = Buffer.isBuffer(res.file) ? res.file.toString('utf8') : String(res.file || res);
        const m = /<script id="config" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
        if (!m) throw new Error('In der Datei steht keine Dashboard-Konfiguration (<script id="config">).');
        const cfg = JSON.parse(m[1]);
        if (!cfg || !cfg.widgets || !cfg.tabs) throw new Error('Konfiguration unvollständig (tabs/widgets fehlen).');
        delete cfg.__adapter;
        const bilder = await this.bilderAuslagern(cfg);
        this.pfadeAnpassen(cfg, meta, pfad);
        const kopiert = await this.dateiBilderUebernehmen(cfg);
        const ver = (/const VERSION = '([^']+)'/.exec(html) || [])[1] || '?';
        const txt = JSON.stringify(cfg);
        await this.setStateAsync('dashboard.config', txt, true);
        const stand = `Version ${ver} aus ${datei}, übernommen ${new Date().toLocaleString('de-DE')} – ${cfg.tabs.length} Seiten, ${Object.keys(cfg.widgets).length} Kacheln` + (bilder ? `, ${bilder} Bilder als Dateien` : '') + (kopiert ? `, ${kopiert} Bilder aus ioBroker-Dateien übernommen` : '');
        await this.setStateAsync('dashboard.stand', stand, true);
        this.log.info('Dashboard-Konfiguration übernommen: ' + stand);
        await this.grundrissEinbauen().catch(e => this.log.warn('Grundriss: ' + e.message));
        return stand;
    }

    /** eingebettete Bilder (data:image/…) als Dateien ablegen → Konfiguration bleibt klein.
     *  Abgelegt in smarthome-dashboard.0/bilder/…, erreichbar über den Web-Adapter. */
    async bilderAuslagern(cfg) {
        const crypto = require('crypto'), fertig = new Map();
        const ersetze = async s => {
            const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(s);
            if (!m || s.length < 2000) return s;
            if (fertig.has(s)) return fertig.get(s);
            const buf = Buffer.from(m[2], 'base64'), ext = m[1].replace('svg+xml', 'svg').replace('jpeg', 'jpg');
            const name = 'bilder/' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '.' + ext;
            await this.writeFileAsync(this.namespace, name, buf);
            const url = `../${this.namespace}/${name}`;
            fertig.set(s, url); return url;
        };
        const lauf = async v => {
            if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = typeof v[i] === 'string' ? await ersetze(v[i]) : (await lauf(v[i]), v[i]); }
            else if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = typeof v[k] === 'string' ? await ersetze(v[k]) : (await lauf(v[k]), v[k]); }
        };
        await lauf(cfg);
        return fertig.size;
    }

    /** Bilder, die per Adresse auf ioBroker-Dateien zeigen (z. B. http://…:8081/files/0_userdata.0/Bilder/Bild/auto.webp
     *  oder ../0_userdata.0/…), in smarthome-dashboard.0/bilder kopieren → hängt nicht mehr am Admin-Port. */
    async dateiBilderUebernehmen(cfg) {
        const crypto = require('crypto'), fertig = new Map();
        const re = /^(?:https?:\/\/[^/]+\/files\/|\.\.\/|\/)([A-Za-z0-9_-]+\.\d+|0_userdata\.0)\/([^?#"'<>\s]+\.(png|jpe?g|webp|gif|svg))(?:\?.*)?$/i;
        const ersetze = async s => {
            const m = re.exec(s); if (!m || m[1] === this.namespace) return s;
            if (fertig.has(s)) return fertig.get(s);
            try {
                const res = await this.readFileAsync(m[1], decodeURIComponent(m[2]));
                const buf = Buffer.isBuffer(res.file) ? res.file : Buffer.from(res.file || '');
                if (!buf.length) return s;
                const ext = m[3].toLowerCase().replace('jpeg', 'jpg');
                const name = 'bilder/' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '.' + ext;
                await this.writeFileAsync(this.namespace, name, buf);
                const url = `../${this.namespace}/${name}`;
                fertig.set(s, url); return url;
            } catch (e) { this.log.info(`Bild ${m[1]}/${m[2]} nicht übernommen (${e.message}) – bleibt als Adresse`); return s; }
        };
        const lauf = async v => {
            if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = typeof v[i] === 'string' ? await ersetze(v[i]) : (await lauf(v[i]), v[i]); }
            else if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = typeof v[k] === 'string' ? await ersetze(v[k]) : (await lauf(v[k]), v[k]); }
        };
        await lauf(cfg);
        return fertig.size;
    }

    /** Relative Bildpfade der alten Datei (z. B. "Bilder/Bild/auto.webp") zeigen jetzt auf 0_userdata.0 –
     *  das Dashboard liegt ja nicht mehr neben ihnen. */
    pfadeAnpassen(cfg, meta, pfad) {
        const ordner = pfad.includes('/') ? pfad.slice(0, pfad.lastIndexOf('/') + 1) : '';
        const basis = `../${meta}/${ordner}`;
        const re = /^(?!https?:|data:|\/|\.\.\/|#)[^\s"'<>()]+\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i;
        const lauf = v => {
            if (Array.isArray(v)) v.forEach((x, i) => { if (typeof x === 'string') { if (re.test(x)) v[i] = basis + x; } else lauf(x); });
            else if (v && typeof v === 'object') Object.keys(v).forEach(k => { const x = v[k]; if (typeof x === 'string') { if (re.test(x)) v[k] = basis + x; } else lauf(x); });
        };
        lauf(cfg);
    }

    async onStateChange(id, state) {
        if (this.anw) this.anw.stateChange(id, state);
        if (this.tuer) this.tuer.stateChange(id, state);
        if (this.module) this.module.forEach(m => m.stateChange(id, state));
        if (this.sicherung && state) this.sicherung.stateChange(id);
        if (!state || state.ack) return;
        if (id.endsWith('.dashboard.grundriss')) {
            try {
                let txt = state.val;
                // vorherigen Plan aufheben (zum Wiederherstellen einfach den Wert zurück nach dashboard.grundriss kopieren)
                try { const cs0 = await this.getStateAsync('dashboard.config'), alt0 = cs0 && cs0.val && JSON.parse(cs0.val).grundriss;
                    if (alt0) { await this.setObjectNotExistsAsync('dashboard.grundriss_vorher', { type: 'state', common: { role: 'json', name: 'Grundriss vor der letzten Änderung (zum Wiederherstellen nach dashboard.grundriss kopieren)', type: 'string', read: true, write: true, def: '' }, native: {} });
                        await this.setStateAsync('dashboard.grundriss_vorher', JSON.stringify(alt0), true); } } catch (e) { /* kein alter Plan */ }
                // „ergaenzen“: nur die mitgeschickten Geschosse einfügen bzw. ersetzen (gleicher Name), der Rest des Plans bleibt
                const neu = typeof txt === 'string' && txt.trim() ? JSON.parse(txt) : null;
                if (neu && neu.ergaenzen) {
                    const cs = await this.getStateAsync('dashboard.config');
                    const alt = (cs && cs.val && JSON.parse(cs.val).grundriss) || { geschosse: [] };
                    const gs = (alt.geschosse || []).slice();
                    for (const g of neu.geschosse || []) { const i = gs.findIndex(x => x.name === g.name); if (i >= 0) gs[i] = g; else gs.push(g); }
                    const eb = g => typeof g.ebene === 'number' ? g.ebene : (/keller|ug/i.test(g.name) ? -1 : /ober|og|dach/i.test(g.name) ? 1 : 0);
                    gs.sort((a, b) => eb(a) - eb(b));
                    const plan = Object.assign({}, alt, { geschosse: gs }); delete plan.ergaenzen;
                    txt = JSON.stringify(plan);
                    this.log.info('Grundriss ergänzt: ' + (neu.geschosse || []).map(g => g.name).join(', '));
                }
                await this.setStateAsync('dashboard.grundriss', txt, true);
                await this.grundrissEinbauen();
            }
            catch (e) { this.log.warn('Grundriss: ' + e.message); }
            return;
        }
        if (id.endsWith('.dashboard.geraetTauschen') && state.val) {
            let txt;
            try { txt = await this.geraetTauschen(String(state.val)); } catch (e) { txt = 'Fehler: ' + e.message; this.log.warn('Gerät tauschen: ' + e.message); }
            await this.setStateAsync('dashboard.geraetTauschen', txt, true);
            return;
        }
        if (id.endsWith('.dashboard.importieren') && state.val) {
            try { await this.importieren(this.config.importFile); }
            catch (e) { this.log.warn('Import fehlgeschlagen: ' + e.message); }
            await this.setStateAsync('dashboard.importieren', false, true);
        }
    }

    /** „alt → neu“: Adresse/ID überall im Dashboard, im Grundriss und in den Adapter-Einstellungen ersetzen.
     *  Vorher-Stand bleibt in dashboard.config_vorher. Ergebnis steht danach im Datenpunkt selbst. */
    async geraetTauschen(eingabe, ausAdmin) {
        const m = /^\s*(\S+?)\s*(?:→|->|=>|>|\s)\s*(\S+)\s*$/.exec(eingabe);
        if (!m) throw new Error('bitte „alt → neu“ eintragen');
        const alt = m[1], neu = m[2];
        if (alt.length < 6 || alt === neu) throw new Error('Adressen ungültig');
        const zaehl = s => s.split(alt).length - 1, tausch = s => s.split(alt).join(neu);
        let nCfg = 0, nGr = 0, nAd = 0;
        const cs = await this.getStateAsync('dashboard.config');
        if (cs && cs.val && (nCfg = zaehl(cs.val))) {
            await this.setObjectNotExistsAsync('dashboard.config_vorher', { type: 'state', common: { role: 'json', name: 'Dashboard-Konfiguration vor dem letzten Gerätetausch', type: 'string', read: true, write: true, def: '' }, native: {} });
            await this.setStateAsync('dashboard.config_vorher', cs.val, true);
            await this.setStateAsync('dashboard.config', tausch(cs.val), true);
        }
        const gs = await this.getStateAsync('dashboard.grundriss');
        if (gs && gs.val && (nGr = zaehl(gs.val))) await this.setStateAsync('dashboard.grundriss', tausch(gs.val), true);
        const obj = await this.getForeignObjectAsync('system.adapter.' + this.namespace);
        const nat = JSON.stringify((obj && obj.native) || {});
        nAd = zaehl(nat);
        const txt = `${alt} → ${neu}: Dashboard ${nCfg}×, Grundriss ${nGr}×, Adapter-Einstellungen ${nAd}× ersetzt (${new Date().toLocaleString('de-DE')})` + (nCfg + nGr + nAd ? '' : ' – nichts gefunden');
        this.log.info('Gerät getauscht: ' + txt);
        if (ausAdmin) {   // aus dem Einstellungs-Reiter: geänderte Einstellungen ins offene Formular zurückgeben (dort „Speichern“)
            const n0 = (obj && obj.native) || {}, geaendert = { tauschAlt: '', tauschNeu: '' };
            for (const k of Object.keys(n0)) { const s = JSON.stringify(n0[k]); if (s && s.includes(alt)) geaendert[k] = JSON.parse(tausch(s)); }
            return { txt, native: geaendert };
        }
        if (nAd) {   // ändert die Instanz → Adapter startet neu; Ergebnis vorher schreiben
            await this.setStateAsync('dashboard.geraetTauschen', txt, true);
            await this.extendForeignObjectAsync('system.adapter.' + this.namespace, { native: JSON.parse(tausch(nat)) });
        }
        return txt;
    }

    /** Grundriss aus dashboard.grundriss in die Konfiguration übernehmen (Reiter „Grundriss“ nach „Start“) – leer = Reiter entfernen */
    async grundrissEinbauen() {
        const gs = await this.getStateAsync('dashboard.grundriss');
        const cs = await this.getStateAsync('dashboard.config');
        if (!cs || !cs.val || cs.val === '{}') return;
        const cfg = JSON.parse(cs.val), roh = gs && typeof gs.val === 'string' ? gs.val.trim() : '';
        let plan = null;
        if (roh) { plan = JSON.parse(roh); if (!plan || !Array.isArray(plan.geschosse)) throw new Error('JSON braucht „geschosse“: [...]'); }
        const vorher = JSON.stringify(cfg);
        cfg.tabs = (cfg.tabs || []).filter(t => t.id !== 'grundriss');
        if (cfg.widgets) delete cfg.widgets.grundriss;
        delete cfg.grundriss;
        if (plan) {
            cfg.grundriss = plan;
            cfg.widgets.grundriss = { type: 'FloorPlan', title: '', hideTitle: true, items: [] };
            const tab = { id: 'grundriss', title: 'Grundriss', icon: 'floor-plan', rowHeight: 48, gap: 2, fitHeight: true, mobileCells: [], cells: [{ x: 0, y: 0, w: 12, h: 12, widgets: ['grundriss'] }] };
            const i = cfg.tabs.findIndex(t => t.id === (plan.nach || 'start0'));
            cfg.tabs.splice(i >= 0 ? i + 1 : 1, 0, tab);
        }
        const txt = JSON.stringify(cfg);
        if (txt !== vorher) { await this.setStateAsync('dashboard.config', txt, true); this.log.info(plan ? `Grundriss übernommen (${plan.geschosse.length} Geschoss(e))` : 'Grundriss entfernt'); }
    }

    async onMessage(obj) {
        if (!obj || !obj.command) return;
        if (obj.command === 'import') {
            const datei = (obj.message && obj.message.file) || this.config.importFile;
            try { const stand = await this.importieren(datei); if (obj.callback) this.sendTo(obj.from, obj.command, { result: 'Übernommen: ' + stand }, obj.callback); }
            catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'tuerAusScripten') {
            try {
                const r = await ausScriptenLesen(this);
                this.log.info('Haustür: Einstellungen gelesen aus ' + r.scripts.join(', '));
                if (obj.callback) this.sendTo(obj.from, obj.command, { native: r.native, result: 'Übernommen aus: ' + r.scripts.join(', ') + (r.ohne.length ? '. Bitte selbst eintragen: ' + r.ohne.join(', ') : '') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'tvHeizAusScripten') {
            try {
                const tv = await this.scriptSuchen(/XMLTV_URL/), hz = await this.scriptSuchen(/ID_SOMMER_WINTER/);
                if (!tv && !hz) throw new Error('Weder ein TV-Programm- noch ein Sommer/Winter-Script gefunden.');
                const native = Object.assign({}, tv ? tvAusScript(tv.common.source) : {}, hz ? heizungAusScript(hz.common.source) : {});
                const namen = [tv, hz].filter(Boolean).map(o => o.common.name);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + namen.join(', ') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'wwAusScripten') {
            try {
                const ww = await this.scriptSuchen(/dpBoostTrigger/), zk = await this.scriptSuchen(/ZIRKULATION SMART|Zirkulation Smart gestartet/);
                if (!ww && !zk) throw new Error('Weder ein Warmwasser- noch ein Zirkulations-Script gefunden.');
                const native = Object.assign({}, ww ? warmwasserAusScript(ww.common.source) : {}, zk ? zirkulationAusScript(zk.common.source) : {});
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + [ww, zk].filter(Boolean).map(o => o.common.name).join(', ') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'tavAusScript') {
            try {
                const t = await this.scriptSuchen(/DP_E3DC_BAT_SOC|Tavascan-Ladesteuerung|TAVASCAN-LADESTEUERUNG/), st = await this.scriptSuchen(/HAUSHALTS_STROMPREIS/);
                if (!t && !st) throw new Error('Kein Tavascan-Script gefunden.');
                const native = Object.assign({}, t ? tavascanAusScript(t.common.source) : {}, st ? statistikAusScript(st.common.source) : {});
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + [t, st].filter(Boolean).map(o => o.common.name).join(', ') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'anrufmonitorEin') {
            const fb = this.module.find(m => m.name === 'Fritzbox');
            try { if (!fb) throw new Error('Die Fritzbox-Funktion des Adapters ist nicht eingeschaltet.'); const r = await fb.monitorEinschalten(); if (obj.callback) this.sendTo(obj.from, obj.command, { result: r }, obj.callback); }
            catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'geraetTauschen') {
            try {
                const m = obj.message || {}, r = await this.geraetTauschen(`${String(m.alt || '').trim()} → ${String(m.neu || '').trim()}`, true);
                await this.setStateAsync('dashboard.geraetTauschen', r.txt, true);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native: r.native, result: r.txt + '. Jetzt „Speichern und schließen“ und das Dashboard neu laden.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'datenAusScripten') {
            try {
                const q = {}, namen = [];
                for (const [k, re] of [['solar', /api\.forecast\.solar/], ['energie', /POWER_HOME[\s\S]*Gestern/], ['abreg', /DERATE_AT_POWER_VALUE/], ['pollen', /s31fg\.json/], ['kamin', /Verlauf_Brennraum/]]) {
                    const o = await this.scriptSuchen(re); if (o) { q[k] = o.common.source; namen.push(o.common.name); }
                }
                if (!namen.length) throw new Error('Keines der fünf Scripts gefunden.');
                if (obj.callback) this.sendTo(obj.from, obj.command, { native: datenAusScripten(q), result: 'Übernommen aus: ' + namen.join(', ') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'haushaltAusScripten' || obj.command === 'zaehlerAusScripten') {
            try {
                const hh = obj.command === 'haushaltAusScripten';
                const muster = hh ? [['wm', /ID_WM_STATE/], ['tr', /ID_TROCKNER_STATE/], ['wk', /ID_ZIEL_HTML/], ['sp', /BSH_Common_Option_RemainingProgramTime/], ['diag', /Waschkueche_Diagnose|MIN_BETRIEBS_WATT/]]
                    : [['tibber', /node_data\.json/], ['wasser', /mqttZaehlerstand/], ['rund', /Batterie_SoC_gerundet|RUNDUNGS-SKRIPT/]];
                const q = {}, namen = [];
                for (const [k, re] of muster) { const o = await this.scriptSuchen(re); if (o) { q[k] = o.common.source; namen.push(o.common.name); } }
                if (!namen.length) throw new Error('Keines der Scripts gefunden.');
                const native = hh ? haushaltAusScripten(q) : zaehlerAusScripten(q);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + namen.join(', ') + (native.tibberPass ? ' (mit Bridge-Passwort, verschlüsselt)' : '') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'fensterheizungAusScripten') {
            try {
                const objs = await this.getForeignObjectsAsync('script.js.*', 'script') || {};
                const l = Object.values(objs).filter(o => o && o.common && /tado\.\d+\.\d+\.Rooms\.\d+/.test(o.common.source || '') && /Fenster [^'"]+ 🔓/.test(o.common.source || ''));
                if (!l.length) throw new Error('Keine Scripts „Heizungssteuerung …“ gefunden.');
                const native = fensterheizungAusScripten(l.map(o => o.common.source));
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: `${native.fhRaeume.length} Räume übernommen aus: ${l.map(o => o.common.name).join(', ')}. Jetzt „Speichern und schließen“.` }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'eingangAusScripten') {
            try {
                const muster = [['nacht', /nachtcheckId|isAstroDay\(\)/], ['tuer', /ID_KELLERTUER|ID_HAUSTUER\s*=/], ['post', /ID_B_EINWURF|BRIEFKASTEN/], ['door', /dpDoorbirdTrigger|Doorbell\.1\.trigger/]];
                const q = {}, namen = [];
                for (const [k, re] of muster) { const o = await this.scriptSuchen(re); if (o) { q[k] = o.common.source; namen.push(o.common.name); } }
                if (!namen.length) throw new Error('Keines der Scripts gefunden (Nachtcheck, Türstatus, Briefkasten, Doorbird).');
                const native = eingangAusScripten(q);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + namen.join(', ') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'wandtabletAusScripten') {
            try {
                const muster = [['zone', /occupancy_3[\s\S]*Tablet_Zone|DP_ZONE/], ['wand', /dpShellySwitch|isInScreensaver/], ['apps', /steuereTabletApp/]];
                const q = {}, namen = [];
                for (const [k, re] of muster) { const o = await this.scriptSuchen(re); if (o) { q[k] = o.common.source; namen.push(o.common.name); } }
                if (!namen.length) throw new Error('Keines der Scripts gefunden (FP400_Tablet_Zone, Wandtablet, Manuell Tablet).');
                const native = wandtabletAusScripten(q);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + namen.join(', ') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'rollosAusScripten') {
            try {
                const muster = [['alle', /shellyRollos|istTerrasse/], ['bad', /Außenrollo|timer_laufzeit2/], ['markise', /idVolantStatus|FAHRZEIT_MAX_S/]];
                const q = {}, namen = [];
                for (const [k, re] of muster) { const o = await this.scriptSuchen(re); if (o) { q[k] = o.common.source; namen.push(o.common.name); } }
                if (!namen.length) throw new Error('Keines der Scripts gefunden (Rolloschaltung, Bad Rolloschaltung, Markise).');
                const dash = await this.getStateAsync('dashboard.config').catch(() => null);
                const native = rollosAusScripten(q, dash && dash.val);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + namen.join(', ') + '. Namen der Rollos aus dem Dashboard. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'lichtAusScripten') {
            try {
                const muster = [['bad', /manuell_ein[\s\S]*shellyLichtId|shellyLichtId[\s\S]*manuell_ein/], ['wc', /zigbeeLichtId[\s\S]*pufferZeit/], ['allesAus', /scene\.0\.Alles[\s\S]*getState\('0_userdata\.0\.Markise\.Volant'\)/],
                    ['badRechts', /click_rechts_oben/], ['badLinks', /idTaster1[\s\S]*idRolloPos/], ['badInnen', /on\(\{\s*id:\s*'0_userdata\.0\.Bad\.Rollo'/], ['holzDimmer', /dpFernbedienung[\s\S]*brightness_move/],
                    ['kueche', /lichterMoveUp|shellysMoveDown/], ['schlaf', /taster1_toggle/], ['wzHolz', /const licht1\s*=[\s\S]*click3Hold/], ['wzGang', /t_press13/], ['mitschalten', /^\s*on\(\{\s*id:\s*'[^']+',\s*change:\s*'ne'\s*\},\s*function\s*\(obj\)\s*\{\s*if \(obj\.state\.val === true\)\s*\{\s*setState\('[^']+',\s*true\);\s*\}\s*\}\);\s*$/]];
                const q = {}, namen = [];
                for (const [k, re] of muster) { const o = await this.scriptSuchen(re); if (o) { q[k] = o.common.source; namen.push(o.common.name); } }
                if (!namen.length) throw new Error('Keines der Licht- und Schalter-Scripts gefunden.');
                const dash = await this.getStateAsync('dashboard.config').catch(() => null);
                const native = lichtAusScripten(q, dash && dash.val);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: `${native.liBewegung.length} Bewegungslichter und ${native.liTaster.length} Taster-Regeln übernommen aus: ${namen.join(', ')}. Jetzt „Speichern und schließen“.` }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'waechterAusScript') {
            try {
                const o = await this.scriptSuchen(/info\.connection[\s\S]*extendObject\('system\.adapter\./);
                if (!o) throw new Error('Kein Script „homekitcontroler_restart“ gefunden.');
                const native = waechterAusScript(o.common.source);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + o.common.name + '. Weitere Adapter kannst du in der Liste ergänzen. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'tvSenderMagenta') {
            if (obj.callback) this.sendTo(obj.from, obj.command, { native: { tvSender: STANDARD_SENDER.map(x => Object.assign({}, x)) }, result: STANDARD_SENDER.length + ' Sender in der Reihenfolge von MagentaTV eingetragen. Jetzt „Speichern und schließen“.' }, obj.callback);
        } else if (obj.command === 'ganglichtAusScript') {
            try {
                const o = await this.scriptSuchen(/SHELLY_PREFIX[\s\S]*idPresence|GANG 1\. OG/);
                if (!o) throw new Error('Kein Script „Lichtschaltung_Gang_1__OG“ gefunden.');
                const native = ganglichtAusScript(o.common.source);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + o.common.name + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'kschutzAusScript') {
            try {
                const o = await this.scriptSuchen(/idDunstabzugRelais|Kaminkehrer[\s\S]*Dunstabzug/);
                if (!o) throw new Error('Kein Script „Kaminofenschaltung“ gefunden.');
                const native = kschutzAusScript(o.common.source);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + o.common.name + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'fritzAusScript') {
            try {
                const f = await this.scriptSuchen(/GetCallList/);
                if (!f) throw new Error('Kein Fritz_Direkt-Script gefunden.');
                const native = fritzAusScript(f.common.source);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + f.common.name + (native.fritzPass ? ' (mit Fritzbox-Zugang)' : '') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'sonosAusScript') {
            try {
                const o = await this.scriptSuchen(/ZoneGroupTopology/);
                if (!o) throw new Error('Kein Sonos_Direkt-Script gefunden.');
                const native = sonosAusScript(o.common.source);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native, result: 'Übernommen aus: ' + o.common.name + ` (${(native.sonosPlayer || []).length} Lautsprecher). Jetzt „Speichern und schließen“.` }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        } else if (obj.command === 'anwAusScript') {
            try {
                const r = await ausScriptLesen(this);
                this.log.info(`Anwesenheit: Einstellungen aus Script „${r.name}“ gelesen – ${r.native.personen.map(p => p.name).join(', ')}`);
                if (obj.callback) this.sendTo(obj.from, obj.command, { native: r.native, result: `Aus „${r.name}“ übernommen: ${r.native.personen.length} Personen` + (r.mitPasswort ? ' und Fritzbox-Zugang' : ' (Fritzbox-Passwort bitte selbst eintragen)') + '. Jetzt „Speichern und schließen“.' }, obj.callback);
            } catch (e) { if (obj.callback) this.sendTo(obj.from, obj.command, { error: e.message }, obj.callback); }
        }
    }

    onUnload(callback) {
        try { if (this.sicherung) this.sicherung.stop(); if (this.anw) this.anw.stop(); (this.module || []).forEach(m => m.stop()); this.setState('info.connection', false, true); } catch (e) { /* egal */ }
        // Haustür meldet den Webhook bei der Bridge ab – höchstens 3 s warten
        const fertig = () => { if (!this._weg) { this._weg = true; callback(); } };
        setTimeout(fertig, 3000);
        (this.tuer ? this.tuer.stop() : Promise.resolve()).catch(() => {}).finally(fertig);
    }
}

if (require.main !== module) module.exports = options => new SmarthomeDashboard(options);
else new SmarthomeDashboard();
