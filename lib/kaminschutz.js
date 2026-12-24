'use strict';
/**
 * Kaminofen-Schutz (ersetzt das Script „Kaminofenschaltung“)
 *  • Dunstabzug-Steckdose bekommt nur Strom, wenn der Ofen aus ist ODER ein Fenster/eine Tür offen ist
 *  • „Ofen an“ = LED-Status ≠ „aus“ ODER Brennraum ≥ 60 °C (aus erst unter 40 °C)
 *  • Notbetrieb von Hand (Schalter „Kaminkehrer“): Ofen gilt immer als an
 *  • Notbetrieb automatisch: kommt vom Ofen 2 Min keine neue Messung, gilt er als an;
 *    zurück erst nach zwei frischen Messungen hintereinander
 *  • übersetzt die Shelly-BLE-Kontakte (1/0) auf die bisherigen Datenpunkte (true/false)
 */
const { Basis, zahl } = require('./basis');

const offen = v => v === true || v === 1 || /^(true|1|open|offen|on)$/i.test(String(v == null ? '' : v).trim());

class Kaminschutz extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Kaminofen-Schutz');
        this.probe = cfg.kschutzProbe !== false;
        const liste = v => (Array.isArray(v) ? v : String(v || '').split(/[,;\n]+/)).map(x => String(x).trim()).filter(Boolean);
        const U = '0_userdata.0.Kaminofen.';
        this.dp = {
            led: cfg.ksLed || 'parser.0.LED Status', temp: cfg.ksTemp || 'parser.0.Brennraumtemperatur',
            kehrer: cfg.ksKehrer || U + 'Kaminkehrer', relais: cfg.ksRelais || 'sonoff.0.SteckdoseDunstabzug.POWER',
            betrieb: this.probe ? `${adapter.namespace}.probe.Kaminschutz.Kaminofenbetrieb` : (cfg.ksBetrieb || U + 'Kaminofenbetrieb'),
            not: this.probe ? `${adapter.namespace}.probe.Kaminschutz.Notbetrieb` : U + 'Notbetrieb',
            freigabe: this.probe ? `${adapter.namespace}.probe.Kaminschutz.Freigabe_Dunstabzug` : U + 'Freigabe_Dunstabzug',
        };
        this.oeffner = liste(cfg.ksOeffner);
        // Shelly-Übersetzung: "quelle=ziel"
        this.shelly = liste(cfg.ksShelly).map(x => x.split('=').map(s => s.trim())).filter(x => x.length === 2 && x[0] && x[1]);
        this.c = { offlineMs: zahl(cfg.ksOfflineMin, 2) * 60000 * zahl(cfg._ksTakt, 1), an: zahl(cfg.ksAnTemp, 60), aus: zahl(cfg.ksAusTemp, 40) };
        this.z = { heiss: false, offline: false, frisch: 0, letzteTs: 0 };
    }

    async start() {
        for (const id of [this.dp.led, this.dp.temp, this.dp.kehrer, this.dp.relais, ...this.oeffner, ...this.shelly.map(x => x[0])]) await this.abo(id);
        for (const id of [this.dp.led, this.dp.temp, this.dp.kehrer, ...this.oeffner]) this.on(id, () => this.pruefen());
        for (const [q, z] of this.shelly) this.on(q, o => {
            const v = offen(o.state.val);
            if (this.probe) return this.log(`Probe: würde ${z} auf ${v} setzen (Shelly ${q})`);
            this.setze(z, v, { type: 'boolean', role: 'sensor.window', name: 'Fenster/Tür offen (aus Shelly übersetzt)' }).then(() => this.pruefen());   // eigene Schreibvorgänge lösen keinen Handler aus
        });
        this.z.letzteTs = this.messTs();
        this.alle(() => this.pruefen(), 15000 * zahl(this.a.config._ksTakt, 1));
        await this.pruefen();
        this.log(`gestartet${this.probe ? ' (Probebetrieb – schaltet nicht)' : ''}: Notbetrieb nach ${Math.round(this.c.offlineMs / 60000 * 10) / 10} Min ohne Messung, Ofen an ab ${this.c.an} °C, ${this.oeffner.length} Fenster/Türen`);
        return true;
    }

    /** Zeit der jüngsten Messung vom Ofen (Parser aktualisiert den Zeitstempel bei jeder erfolgreichen Abfrage) */
    messTs() { return Math.max(...[this.dp.temp, this.dp.led].map(id => (this.getState(id) || {}).ts || 0)); }

    async pruefen() {
        const jetzt = Date.now(), ts = this.messTs();
        // ---- erreichbar? ----
        if (ts > this.z.letzteTs) { this.z.letzteTs = ts; if (this.z.offline) this.z.frisch++; }
        if (!this.z.offline && ts && jetzt - ts > this.c.offlineMs) {
            this.z.offline = true; this.z.frisch = 0;
            this.log(`Ofen meldet sich seit ${Math.round((jetzt - ts) / 60000)} Min nicht – automatischer Notbetrieb (Dunstabzug nur bei offenem Fenster)`, 'warn');
        } else if (!ts && !this.z.offline) { this.z.offline = true; this.z.frisch = 0; this.log('keine Messwerte vom Ofen – automatischer Notbetrieb', 'warn'); }
        if (this.z.offline && this.z.frisch >= 2) { this.z.offline = false; this.log('Ofen meldet sich wieder – Automatik übernimmt'); }
        // ---- brennt? ----
        const t = parseFloat(String(this.val(this.dp.temp)).replace(',', '.'));
        if (isFinite(t) && !this.z.offline) { if (t >= this.c.an) this.z.heiss = true; else if (t < this.c.aus) this.z.heiss = false; }
        const led = String(this.val(this.dp.led) == null ? 'aus' : this.val(this.dp.led)).trim().toLowerCase();
        const ledAn = led !== '' && led !== 'aus';
        const hand = offen(this.val(this.dp.kehrer));
        const ofenAn = hand || this.z.offline || ledAn || this.z.heiss;
        const not = hand ? 'hand' : this.z.offline ? 'offline' : '';
        const auf = this.oeffner.filter(id => offen(this.val(id)));
        const freigabe = auf.length > 0 || !ofenAn;
        await this.setze(this.dp.betrieb, ofenAn, { type: 'boolean', role: 'indicator', name: 'Kaminofen in Betrieb (für den Dunstabzug)' });
        await this.setze(this.dp.not, not, { type: 'string', role: 'text', name: 'Notbetrieb: "" = Automatik, "hand" = Schalter Kaminkehrer, "offline" = Ofen meldet sich nicht' });
        await this.setze(this.dp.freigabe, freigabe, { type: 'boolean', role: 'indicator', name: 'Dunstabzug darf Strom haben' });
        // ---- Steckdose ----
        const ist = this.val(this.dp.relais);
        if (ist == null || offen(ist) !== freigabe) {
            const grund = freigabe ? (auf.length ? 'Fenster/Tür offen' : 'Ofen aus') : (hand ? 'Notbetrieb von Hand' : this.z.offline ? 'Ofen meldet sich nicht' : this.z.heiss && !ledAn ? `Brennraum ${Math.round(t)} °C` : 'Ofen an');
            if (this.probe) { if (this.z.gemeldet !== freigabe) { this.z.gemeldet = freigabe; this.log(`Probe: würde Dunstabzug ${freigabe ? 'freigeben' : 'sperren'} (${grund})`); } return; }
            this.log(`Dunstabzug ${freigabe ? 'frei' : 'gesperrt'} (${grund})`);
            await this.schalte(this.dp.relais, freigabe);
        }
    }
}

/** Einstellungen aus dem Script „Kaminofenschaltung“ lesen */
function kschutzAusScript(src) {
    const k = {}; let m; const re = /const\s+(\w+)\s*=\s*['"]([^'"]+)['"]/g;
    while ((m = re.exec(src))) k[m[1]] = m[2];
    const n = {};
    if (k.idLedStatus) n.ksLed = k.idLedStatus;
    if (k.idKaminkehrer) n.ksKehrer = k.idKaminkehrer;
    if (k.idKaminBetrieb) n.ksBetrieb = k.idKaminBetrieb;
    if (k.idDunstabzugRelais) n.ksRelais = k.idDunstabzugRelais;
    const arr = (src.match(/triggerDunstabzug\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
    n.ksOeffner = arr.split(',').map(s => s.trim()).filter(s => s && s !== 'idKaminBetrieb').map(s => k[s] || s.replace(/['"]/g, '')).filter(s => /\./.test(s)).join(', ');
    const pairs = [];
    const blocks = src.split(/\bon\(\s*\{/).slice(1);
    for (const b of blocks) { const q = (b.match(/id:\s*(\w+)/) || [])[1], z = (b.match(/setState\(\s*(\w+)\s*,\s*istOffen/) || [])[1]; if (q && z && k[q] && k[z]) pairs.push(k[q] + '=' + k[z]); }
    n.ksShelly = pairs.join(', ');
    return n;
}

module.exports = { Kaminschutz, kschutzAusScript };
