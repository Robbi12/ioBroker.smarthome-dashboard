'use strict';
/*
 * Zirkulation – Schritt 4b (vorher Script „Zirkulation_Smart“)
 *  Feste Zeiten (im Dashboard änderbar), Laufzeit je Durchgang, nur bei Anwesenheit und nicht im Urlaub,
 *  Lauf beim Heimkommen, Taster am Shelly, Start/Stop-Knöpfe, Sperrzeit, Wächter, Statistik.
 *  Fremde Einschaltungen (z. B. Legionellenschutz) werden nicht verkürzt.
 * Einstellungen (Zeiten, Laufzeit, Automatik …) bleiben Datenpunkte unter <prefix> – so ändert sie das Dashboard.
 * Probebetrieb: liest die Einstellungen von dort, schreibt Status/Statistik nach smarthome-dashboard.<inst>.probe.Zirkulation
 * und schaltet die Pumpe NICHT – „Probe: würde …“ im Log.
 */
const { Basis } = require('./basis');

const EINST = {
    Start: [false, { type: 'boolean', role: 'button', name: 'Einen Durchgang starten' }],
    Stop: [false, { type: 'boolean', role: 'button', name: 'Pumpe sofort aus' }],
    Automatik: [true, { type: 'boolean', role: 'switch', name: 'Zeitplan aktiv' }],
    NurAnwesend: [true, { type: 'boolean', role: 'switch', name: 'Nur bei Anwesenheit' }],
    Heimkommen: [true, { type: 'boolean', role: 'switch', name: 'Lauf beim Heimkommen' }],
    Zeiten: ['05:00, 11:00, 17:00', { type: 'string', role: 'text', name: 'Startzeiten (HH:MM, kommagetrennt)' }],
    Laufzeit_Min: [10, { type: 'number', role: 'level', unit: 'min', min: 1, max: 30, name: 'Laufzeit pro Durchgang' }],
    Sperre_Min: [30, { type: 'number', role: 'level', unit: 'min', min: 0, max: 240, name: 'Mindestabstand zwischen Läufen' }],
};
const STATUS = {
    Aktiv: [false, { type: 'boolean', role: 'indicator', name: 'Pumpe läuft' }], Ende: [0, { type: 'number', role: 'value.time', name: 'Läuft bis (ms)' }],
    Grund: ['', { type: 'string', role: 'text', name: 'Grund des letzten Laufs' }], Letzter: [0, { type: 'number', role: 'value.time', name: 'Letzter Start (ms)' }],
    Naechster: ['', { type: 'string', role: 'text', name: 'Nächster geplanter Lauf' }], Heute_Laeufe: [0, { type: 'number', role: 'value', name: 'Läufe heute' }],
    Heute_Minuten: [0, { type: 'number', role: 'value', unit: 'min', name: 'Laufzeit heute' }],
    Heute_Liste: ['[]', { type: 'string', role: 'json', name: 'Läufe heute (Zeit, Grund, Minuten)' }],
};

class Zirkulation extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Zirkulation');
        this.probe = cfg.zirkProbe !== false;
        this.E = (cfg.zirkPrefix || '0_userdata.0.Zirkulation').replace(/\.$/, '');          // Einstellungen + Knöpfe
        this.S = this.probe ? `${adapter.namespace}.probe.Zirkulation` : this.E;             // Status + Statistik
        this.relais = cfg.zirkRelais || ''; this.taster = cfg.zirkTaster || '';
        this.urlaub = cfg.zirkUrlaub || '0_userdata.0.Warmwasser.Warmwasser_Urlaub';
        this.personen = String(cfg.zirkPersonen || '').split(/[,;\s]+/).filter(Boolean);
        this.takt = Number(cfg._zirkTakt) || 1;
        this.eigeneEin = 0; this.tasterZeit = 0; this.laufStart = 0; this.sollEnde = 0; this.bekannt = null; this.timerAus = null; this.beruhigen = null;
    }
    num(id, d) { const v = Number(this.val(id)); return this.val(id) != null && isFinite(v) ? v : d; }
    bool(id) { const v = this.val(id); return v === true || v === 'true' || v === 1; }
    e(k) { return this.E + '.' + k; }
    s(k) { return this.S + '.' + k; }
    /** Liste der heutigen Läufe pflegen: [{t, g, m}] – zeigt im Dashboard, wann und warum die Pumpe lief */
    async liste(fn) { let l; try { l = JSON.parse(this.val(this.s('Heute_Liste')) || '[]'); } catch (e) { l = []; } if (!Array.isArray(l)) l = []; fn(l); await this.setze(this.s('Heute_Liste'), JSON.stringify(l.slice(-30))); }
    anwesend() { const da = this.personen.filter(id => this.val(id) != null); return !da.length || da.some(id => this.bool(id)); }
    relaisSetzen(an, grund) {
        if (this.probe) return this.log(`Probe: würde die Pumpe ${an ? 'einschalten' : 'ausschalten'}${grund ? ' (' + grund + ')' : ''}`);
        return this.schalte(this.relais, an);
    }
    async starten(grund, minuten, auto, force) {
        const kurzVorher = this.bool(this.relais) && String(this.val(this.s('Grund'))) === 'Extern' && Date.now() - this.laufStart < 120000;
        if (auto) {
            const weg = async w => { await this.liste(l => l.push({ t: Date.now(), g: grund, x: w })); return this.log(`${grund} übersprungen (${w})`); };   // auch Übersprungenes in die Tagesliste
            if (this.bool(this.urlaub)) return weg('Urlaubsmodus');
            if (this.bool(this.e('NurAnwesend')) && !this.anwesend()) return weg('niemand zu Hause');
            if (!kurzVorher && Date.now() - this.num(this.s('Letzter'), 0) < this.num(this.e('Sperre_Min'), 30) * 60000) return this.log(`${grund} übersprungen (lief gerade erst)`);
        }
        const min = Math.max(1, Math.min(30, minuten || this.num(this.e('Laufzeit_Min'), 10))), ende = Date.now() + min * 60000 * this.takt;
        if (!force && !kurzVorher && this.bool(this.relais) && this.num(this.s('Ende'), 0) > ende) return this.log(`${grund} – Pumpe läuft bereits länger (${this.val(this.s('Grund'))}), bleibt so`);
        if (kurzVorher) this.log(`Pumpe wurde kurz vorher von außen eingeschaltet – übernehme mit ${min} Min`);
        this.eigeneEin = Date.now();
        if (this.bool(this.relais) && this.laufStart && Date.now() - this.laufStart < 120000) await this.liste(l => { const e = l[l.length - 1]; if (e && e.t === this.laufStart) e.g = grund; });   // läuft schon (Taster/Extern) → Grund nachtragen
        await this.setze(this.s('Letzter'), Date.now()); await this.setze(this.s('Grund'), grund); await this.setze(this.s('Ende'), ende);
        this.sollEnde = ende;
        if (this.timerAus) clearTimeout(this.timerAus);
        this.timerAus = this.nachher(() => { this.timerAus = null; this.log('Laufzeit vorbei, aus'); this.relaisSetzen(false, 'Laufzeit vorbei'); }, min * 60000 * this.takt);
        if (this.probe) this.log(`Probe: würde die Pumpe für ${min} Min einschalten (${grund})`);
        else { if (!this.bool(this.relais)) this.schalte(this.relais, true); this.log(`an für ${min} Min (${grund})`); }
    }
    stoppen(grund) {
        if (this.timerAus) { clearTimeout(this.timerAus); this.timerAus = null; }
        this.sollEnde = 0;
        this.relaisSetzen(false, grund);
        if (!this.probe) this.log(`aus (${grund})`);
    }
    async relaisAuswerten() {
        const an = this.bool(this.relais);
        if (an === this.bekannt) return;
        this.bekannt = an;
        await this.setze(this.s('Aktiv'), an);
        if (an) {
            this.laufStart = Date.now();
            await this.setze(this.s('Letzter'), this.laufStart);
            await this.setze(this.s('Heute_Laeufe'), this.num(this.s('Heute_Laeufe'), 0) + 1);
            const grund = Date.now() - this.eigeneEin <= 8000 ? String(this.val(this.s('Grund')) || '') : Date.now() - this.tasterZeit < 8000 ? 'Taster' : 'Extern';
            await this.liste(l => l.push({ t: this.laufStart, g: grund }));
            if (Date.now() - this.eigeneEin > 8000) {
                if (Date.now() - this.tasterZeit < 8000) return this.starten('Taster', 0, false, true);
                this.log('Pumpe wurde von außen eingeschaltet (Shelly-App, Legionellenschutz o. Ä.)');
                const autoAus = this.num(this.relais.replace('.Switch', '.AutoTimerOffDelay'), 1800), autoAn = this.bool(this.relais.replace('.Switch', '.AutoTimerOff'));
                await this.setze(this.s('Grund'), 'Extern'); await this.setze(this.s('Ende'), autoAn ? Date.now() + autoAus * 1000 : 0);
            }
        } else {
            if (this.timerAus) { clearTimeout(this.timerAus); this.timerAus = null; }
            this.sollEnde = 0;
            this.log('Pumpe ist aus' + (this.laufStart ? ` (lief ${Math.round((Date.now() - this.laufStart) / 60000)} Min)` : ''));
            if (this.laufStart) await this.liste(l => { const e = l[l.length - 1]; if (e && e.t === this.laufStart) e.m = Math.round((Date.now() - this.laufStart) / 60000); });
            if (this.laufStart) await this.setze(this.s('Heute_Minuten'), Math.round((this.num(this.s('Heute_Minuten'), 0) + (Date.now() - this.laufStart) / 60000) * 10) / 10);
            this.laufStart = 0;
            await this.setze(this.s('Ende'), 0);
        }
    }
    zeiten() {
        const roh = String(this.val(this.e('Zeiten')) || '');
        return [...new Set(roh.split(/[,;\s]+/).filter(t => /^\d{1,2}:\d{2}$/.test(t)))].map(t => t.split(':').map(Number))
            .filter(([h, m]) => h < 24 && m < 60).sort((a, b) => a[0] * 60 + a[1] - (b[0] * 60 + b[1]));
    }
    zeitenSauber() {
        const roh = String(this.val(this.e('Zeiten')) || ''), z = n => String(n).padStart(2, '0');
        const sauber = this.zeiten().map(([h, m]) => z(h) + ':' + z(m)).join(', ');
        if (!this.probe && sauber !== roh) this.setze(this.e('Zeiten'), sauber);
        this.naechster();
    }
    naechster() {
        const d = new Date(), nun = d.getHours() * 60 + d.getMinutes(), z = n => String(n).padStart(2, '0'), zt = this.zeiten();
        let txt = '';
        if (!this.bool(this.e('Automatik'))) txt = 'Zeitplan aus';
        else if (zt.length) { const n = zt.find(([h, m]) => h * 60 + m > nun); txt = n ? 'heute ' + z(n[0]) + ':' + z(n[1]) : 'morgen ' + z(zt[0][0]) + ':' + z(zt[0][1]); }
        this.setze(this.s('Naechster'), txt);
    }
    async start() {
        if (!this.relais) { this.log('kein Relais (Shelly-Schalter) eingetragen', 'error'); return false; }
        await this.abo(this.E + '.*'); if (this.S !== this.E) await this.abo(this.S + '.*');
        await this.abo(this.relais); await this.abo(this.relais.replace('.Switch', '.AutoTimer*'));
        if (this.taster) await this.abo(this.taster);
        await this.abo(this.urlaub); for (const p of this.personen) await this.abo(p);
        if (!this.probe) for (const [k, [v, c]] of Object.entries(EINST)) {
            await this.a.setForeignObjectNotExistsAsync(this.e(k), { type: 'state', common: Object.assign({ read: true, write: true, def: v }, c), native: {} });
            if (this.val(this.e(k)) == null) { await this.a.setForeignStateAsync(this.e(k), v, true); this.cache.set(this.e(k), { val: v, ack: true }); }
        }
        for (const [k, [v, c]] of Object.entries(STATUS)) if (this.val(this.s(k)) == null) await this.setze(this.s(k), v, c);

        this.on(this.relais, o => { if (!o.state.ack) return; if (this.beruhigen) clearTimeout(this.beruhigen); this.beruhigen = this.nachher(() => { this.beruhigen = null; this.relaisAuswerten(); }, 2500 * this.takt); });
        if (this.taster) this.on(this.taster, o => {
            if (!/push/.test(String(o.state.val))) return;
            this.tasterZeit = Date.now();
            this.nachher(() => { if (this.bool(this.relais) && Date.now() - this.eigeneEin > 8000) this.starten('Taster', 0, false, true); }, 4000 * this.takt);
        });
        this.on(this.e('Start'), o => { if (o.state.val === true) { if (!this.probe) this.setze(this.e('Start'), false); this.starten('Dashboard', 0, false); } });
        this.on(this.e('Stop'), o => { if (o.state.val === true) { if (!this.probe) this.setze(this.e('Stop'), false); this.stoppen('Dashboard'); } });
        this.on(this.e('Zeiten'), o => { if (!o.state.ack && (!o.oldState || o.oldState.val !== o.state.val)) this.zeitenSauber(); else this.naechster(); });
        this.on(this.e('Automatik'), () => this.naechster());
        let vorher = this.anwesend();
        this.personen.forEach(p => this.on(p, o => {
            if (o.oldState && o.oldState.val === o.state.val) return;
            const da = this.anwesend();
            if (da && !vorher && this.bool(this.e('Heimkommen'))) { const h = new Date().getHours(); if (h >= 5 && h < 23) this.starten('Heimkommen', 0, true); }
            vorher = da;
        }));
        this.minutenTakt((h, m) => {
            // Zeitplan
            if (this.bool(this.e('Automatik')) && this.zeiten().some(([hh, mm]) => hh === h && mm === m)) this.starten(`Zeitplan ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, 0, true);
            if (h === 0 && m === 0) { this.setze(this.s('Heute_Laeufe'), this.bool(this.relais) ? 1 : 0); this.setze(this.s('Heute_Minuten'), 0); if (this.bool(this.relais)) this.laufStart = Date.now(); this.setze(this.s('Heute_Liste'), JSON.stringify(this.bool(this.relais) ? [{ t: this.laufStart, g: String(this.val(this.s('Grund')) || '') }] : [])); }
            this.naechster();
            // Wächter
            if (!this.bool(this.relais)) return;
            const ende = this.sollEnde || this.num(this.s('Ende'), 0);
            if (ende > 0 && Date.now() > ende + 60000) { this.log(`Wächter – Pumpe läuft über das Ende (${new Date(ende).toLocaleTimeString('de-DE')}) hinaus`, 'warn'); this.stoppen('Wächter'); }
            else if (ende === 0 && this.laufStart && Date.now() - this.laufStart > 35 * 60000) { this.log('Wächter – Pumpe läuft seit über 35 Min ohne Ende', 'warn'); this.stoppen('Wächter'); }
        });
        // Start: laufende Pumpe übernehmen
        const an = this.bool(this.relais);
        this.bekannt = an; await this.setze(this.s('Aktiv'), an);
        if (an) {
            this.laufStart = Date.now();
            const ende = this.num(this.s('Ende'), 0), rest = Math.max(60000, ende > Date.now() ? ende - Date.now() : this.num(this.e('Laufzeit_Min'), 10) * 60000);
            this.timerAus = this.nachher(() => { this.timerAus = null; this.relaisSetzen(false, 'Laufzeit nach Start'); }, rest);
            this.sollEnde = Date.now() + rest;
            if (!(ende > Date.now())) await this.setze(this.s('Ende'), this.sollEnde);
        } else await this.setze(this.s('Ende'), 0);
        this.zeitenSauber();
        if (this.probe) this.alle(() => this.vergleichen([['Pumpe läuft', this.s('Aktiv'), this.E + '.Aktiv'], ['Nächster Lauf', this.s('Naechster'), this.E + '.Naechster']], `${this.a.namespace}.probe.Zirkulation_Vergleich`), 30000);
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schaltet die Pumpe nicht, Status unter ' + this.S + ')' : ''} · Zeiten ${this.val(this.e('Zeiten'))} · ${this.num(this.e('Laufzeit_Min'), 10)} Min`);
        return true;
    }
}

/** Einstellungen aus dem Script „Zirkulation_Smart“ */
function zirkulationAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const n = {};
    if (s('RELAIS')) n.zirkRelais = s('RELAIS');
    if (s('TASTER')) n.zirkTaster = s('TASTER');
    if (s('URLAUB')) n.zirkUrlaub = s('URLAUB');
    if (s('P')) n.zirkPrefix = s('P').replace(/\.$/, '');
    const p = /const\s+PERSONEN\s*=\s*\[([^\]]*)\]/.exec(src); if (p) n.zirkPersonen = (p[1].match(/'([^']+)'/g) || []).map(x => x.slice(1, -1)).join(', ');
    return n;
}
module.exports = { Zirkulation, zirkulationAusScript };
