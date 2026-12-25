'use strict';
/**
 * Rollos & Markise (ersetzt die Scripts „Rolloschaltung“, „Bad Rolloschaltung“ und „Markise“)
 *  • Alle Rollos: Knopf „Alle schließen“ → jedes Rollo auf seine Zu-Position (nacheinander, 0,6 s Abstand), aus → alle auf 100.
 *    Aussperrschutz: das Terrassenrollo fährt nicht zu, solange die Terrassentür offen ist (auch kurz vor der Fahrt geprüft).
 *    Steht ein Rollo schon auf dem Ziel (±1), wird nicht gefahren. Rückmeldung: 6 s nach der letzten Bewegung
 *    Knopf = false, wenn alle offen (≥ 95), sonst true.
 *  • Taster: Außenrollo (Shelly) – oben = hoch, unten = runter, während der Fahrt = Stopp;
 *    Zigbee-Rollo – auf = Position „auf“, zu = Position „zu“, während der Fahrt (15 s) = Stopp.
 *  • Markise: Wipptaster rechts = runter, links = hoch, Loslassen nach langem Drücken = Stopp, während der Fahrt = Stopp.
 *    Gesperrt, solange das Fenster offen ist (Volant); Volant-Datenpunkt wird gepflegt.
 */
const { Basis, zahl } = require('./basis');

const wahr = v => v === true || v === 1 || v === 'true' || v === '1';
const offen = v => v === 1 || v === true || v === '1' || v === 'true' || v === 'open' || v === 'opened';
const zu = v => v === 0 || v === false || v === '0' || v === 'false' || v === 'closed' || v === 'close';

class Rollos extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Rollos & Markise');
        this.probe = cfg.roProbe !== false;
        const t = zahl(cfg._roTakt, 1), P = `${adapter.namespace}.probe.Rollos`, d = v => String(v || '').trim().replace(/\.$/, '');
        this.c = {
            takt: t,
            alleAn: cfg.roAlleAn !== false, knopf: d(cfg.roKnopf) || '0_userdata.0.Rollo.Alle_Schliessen', knopfRueck: this.probe ? P + '.Alle_Schliessen' : (d(cfg.roKnopf) || '0_userdata.0.Rollo.Alle_Schliessen'),
            tuer: d(cfg.roTuer), rollos: (Array.isArray(cfg.roRollos) ? cfg.roRollos : []).filter(r => r && r.id).map((r, i) => ({ name: String(r.name || 'Rollo ' + (i + 1)), id: d(r.id), zu: zahl(r.zu, 0), terrasse: !!r.terrasse })),
            abstand: 600 * t, ruhe: 6000 * t,
            tasterAn: cfg.roTasterAn !== false,
            aussenTaster: d(cfg.roAussenTaster), aussenCover: d(cfg.roAussenCover), aussenWert: d(cfg.roAussenWert),
            zbTaster: d(cfg.roZbTaster), zbCover: d(cfg.roZbCover), zbAuf: zahl(cfg.roZbAuf, 90), zbZu: zahl(cfg.roZbZu, 30), zbLauf: zahl(cfg.roZbLaufSek, 15) * 1000 * t,
            markiseAn: cfg.roMarkiseAn !== false, mCover: d(cfg.roMarkiseCover), mTaster: d(cfg.roMarkiseTaster), mFenster: d(cfg.roMarkiseFenster),
            mVolant: this.probe ? P + '.Volant' : (d(cfg.roMarkiseVolant) || '0_userdata.0.Markise.Volant'), mMax: zahl(cfg.roMarkiseMaxSek, 60) * 1000 * t,
        };
        this.z = { rueck: null, aussenDruck: 0, zbFahrt: null, mFahrt: null };
    }
    fahre(id, val, text) {
        if (this.probe) return this.log(`Probe: würde ${text} (${id} = ${val})`);
        this.schalte(id, val);
    }

    // ---------- Alle Rollos ----------
    tuerOffen() { const C = this.c; if (!C.tuer || !this.da.has(C.tuer)) return true; return offen(this.val(C.tuer)); }
    alle(schliessen) {
        const C = this.c;
        this.log(`Alle Rollos ${schliessen ? 'schließen' : 'öffnen'}`);
        C.rollos.forEach((r, i) => {
            if (schliessen && r.terrasse && this.tuerOffen()) return this.log(`Aussperrschutz: ${r.name} bleibt offen – Terrassentür ist offen`, 'warn');
            this.nachher(() => {
                if (schliessen && r.terrasse && this.tuerOffen()) return this.log(`Aussperrschutz: ${r.name} im letzten Moment gestoppt – Terrassentür offen`, 'warn');
                const ziel = schliessen ? r.zu : 100, ist = parseInt(this.val(r.id), 10);
                if (!isNaN(ist) && Math.abs(ist - ziel) <= 1) return;
                this.fahre(r.id, ziel, `${r.name} auf ${ziel} % fahren`);
            }, i * C.abstand);
        });
    }
    async rueckmeldung() {
        const C = this.c, l = C.rollos.filter(r => this.da.has(r.id));
        if (!l.length) return;
        const alleAuf = l.every(r => { const v = parseInt(this.val(r.id), 10); return v >= 95 && v <= 100; });
        if (wahr(this.val(C.knopfRueck)) === !alleAuf && this.getState(C.knopfRueck)) return;
        this.log(`Rückmeldung: ${alleAuf ? 'alle Rollos offen' : 'mindestens ein Rollo zu'} → Knopf ${!alleAuf}`, 'debug');
        await this.setze(C.knopfRueck, !alleAuf, { type: 'boolean', role: 'switch', write: true, name: 'Alle Rollos schließen' });
    }

    // ---------- Taster ----------
    aussen(richtung) {
        const C = this.c;
        if (Date.now() - this.z.aussenDruck < 800) return;   // „on“ und „action“ kommen beim selben Druck
        this.z.aussenDruck = Date.now();
        const st = String(this.val(C.aussenCover + '.Status') || '');
        if (C.aussenWert && !this.probe) { this.schalte(C.aussenWert, richtung === 'hoch' ? 1002 : 2002); this.nachher(() => this.schalte(C.aussenWert, 0), 500 * C.takt); }
        if (st === 'opening' || st === 'closing') this.fahre(C.aussenCover + '.Stop', true, 'Außenrollo stoppen');
        else this.fahre(C.aussenCover + (richtung === 'hoch' ? '.Open' : '.Close'), true, `Außenrollo ${richtung}fahren`);
    }
    zb(auf) {
        const C = this.c;
        if (this.z.zbFahrt) { clearTimeout(this.z.zbFahrt); this.z.zbFahrt = null; return this.fahre(C.zbCover + '.state', 'STOP', 'Zigbee-Rollo stoppen'); }
        this.fahre(C.zbCover + '.position', auf ? C.zbAuf : C.zbZu, `Zigbee-Rollo auf ${auf ? C.zbAuf : C.zbZu} % fahren`);
        this.z.zbFahrt = this.nachher(() => { this.z.zbFahrt = null; }, C.zbLauf);
    }

    // ---------- Markise ----------
    fensterZu() { const C = this.c; if (!C.mFenster || !this.da.has(C.mFenster)) return true; return zu(this.val(C.mFenster)); }
    mStop() { if (this.z.mFahrt) { clearTimeout(this.z.mFahrt); this.z.mFahrt = null; } this.fahre(this.c.mCover + '.Stop', true, 'Markise stoppen'); }
    markise(richtung) {
        const C = this.c;
        if (this.z.mFahrt) return this.mStop();
        if (!this.fensterZu()) return this.log('Markise: Fenster offen – Volant gesperrt, fährt nicht');
        const p = this.val(C.mCover + '.Position');
        if (typeof p === 'number') { if (richtung === 'runter' && p <= 0) return; if (richtung === 'hoch' && p >= 100) return; }
        this.fahre(C.mCover + (richtung === 'runter' ? '.Close' : '.Open'), true, `Markise ${richtung}fahren`);
        this.log(`Markise fährt ${richtung}`);
        this.z.mFahrt = this.nachher(() => { this.z.mFahrt = null; }, C.mMax);
    }
    async volant() { await this.setze(this.c.mVolant, this.fensterZu(), { type: 'boolean', role: 'indicator', name: 'Markise: Volant frei (Fenster zu)' }); }

    async start() {
        const C = this.c, teile = [];
        if (C.alleAn && C.rollos.length) {
            await this.abo(C.knopf); if (C.knopfRueck !== C.knopf) await this.abo(C.knopfRueck); if (C.tuer) await this.abo(C.tuer);
            for (const r of C.rollos) {
                await this.abo(r.id);
                this.on(r.id, o => { if (!o.state.ack || (o.oldState && o.oldState.val === o.state.val)) return; if (this.z.rueck) clearTimeout(this.z.rueck); this.z.rueck = this.nachher(() => this.rueckmeldung(), C.ruhe); });
            }
            this.on(C.knopf, o => { if (!o.state.ack) this.alle(wahr(o.state.val)); });
            this.nachher(() => this.rueckmeldung(), 1000 * C.takt);
            teile.push(`${C.rollos.length} Rollos${C.tuer ? ' mit Aussperrschutz' : ''}`);
        }
        if (C.tasterAn && C.aussenTaster && C.aussenCover) {
            for (const s of ['.on', '.off', '.action']) await this.abo(C.aussenTaster + s);
            await this.abo(C.aussenCover + '.*'); if (C.aussenWert) await this.abo(C.aussenWert);
            this.on(C.aussenTaster + '.on', o => { if (o.state.val === true) this.aussen('hoch'); });
            this.on(C.aussenTaster + '.off', o => { if (o.state.val === true) this.aussen('runter'); });
            this.on(C.aussenTaster + '.action', o => { const a = String(o.state.val || ''); if (a === 'on' || a === 'brightness_move_up') this.aussen('hoch'); if (a === 'off' || a === 'brightness_move_down') this.aussen('runter'); });
            teile.push('Taster Außenrollo');
        }
        if (C.tasterAn && C.zbTaster && C.zbCover) {
            await this.abo(C.zbTaster + '.open'); await this.abo(C.zbTaster + '.close'); await this.abo(C.zbCover + '.*');
            this.on(C.zbTaster + '.open', o => { if (o.state.val === true) this.zb(true); });
            this.on(C.zbTaster + '.close', o => { if (o.state.val === true) this.zb(false); });
            teile.push('Taster Zigbee-Rollo');
        }
        if (C.markiseAn && C.mCover && C.mTaster) {
            await this.abo(C.mCover + '.*'); await this.abo(C.mTaster + '.action'); await this.abo(C.mVolant); if (C.mFenster) await this.abo(C.mFenster);
            this.on(C.mCover + '.Position', o => { if (o.state.val === 0 || o.state.val === 100) { if (this.z.mFahrt) clearTimeout(this.z.mFahrt); this.z.mFahrt = null; } });
            this.on(C.mTaster + '.action', o => {
                const a = String(o.state.val || '');
                if (/^brightness_stop_(left|right)$/.test(a)) { if (this.z.mFahrt) this.mStop(); }
                else if (/^(on|off|brightness_move_(up|down))_right$/.test(a)) this.markise('runter');
                else if (/^(on|off|brightness_move_(up|down))_left$/.test(a)) this.markise('hoch');
            });
            if (C.mFenster) this.on(C.mFenster, () => this.volant());
            await this.volant();
            teile.push('Markise' + (C.mFenster ? ' mit Volant-Sperre' : ''));
        }
        if (!teile.length) { this.log('nichts eingerichtet', 'warn'); return false; }
        this.log(`gestartet${this.probe ? ' (Probebetrieb – fährt nichts)' : ''}: ${teile.join(' · ')}`);
        return true;
    }
}

/** Namen der Rollos aus der Dashboard-Konfiguration (früher Jarvis): Gerät, dessen Zustände den Position-Datenpunkt enthalten */
function rolloNamen(cfg) {
    const namen = {};
    try {
        const c = typeof cfg === 'string' ? JSON.parse(cfg) : cfg;
        for (const d of Object.values((c && c.devices) || {})) {
            if (!d || !d.name || !d.states) continue;
            for (const st of Object.values(d.states)) if (st && typeof st.state === 'string' && /Position$/.test(st.state) && !namen[st.state]) namen[st.state] = String(d.name).trim();
        }
    } catch (e) { /* keine Konfiguration */ }
    return namen;
}
/** Einstellungen aus den Scripts lesen: q = { alle, bad, markise }, dashCfg = Dashboard-Konfiguration für die Namen */
function rollosAusScripten(q, dashCfg) {
    const n = {}, m = (s, re) => { const x = s && re.exec(s); return x ? x[1] : null; };
    if (q.alle) {
        n.roAlleAn = true;
        const k = m(q.alle, /triggerDatenpunkt\s*=\s*'([^']+)'/); if (k) n.roKnopf = k;
        n.roTuer = m(q.alle, /sensorTerrassentuer\s*=\s*'([^']+)'/) || '';
        n.roRollos = [...q.alle.matchAll(/\{\s*id:\s*'([^']+)',\s*zuWert:\s*(\d+),\s*istTerrasse:\s*(true|false)\s*\}\s*,?\s*(?:\/\/\s*([^\n]*))?/g)]
            .map((x, i) => ({ name: ((x[4] || '').replace(/\(.*?\)/g, '').trim()) || 'Rollo ' + (i + 1), id: x[1], zu: Number(x[2]), terrasse: x[3] === 'true' }));
        const namen = rolloNamen(dashCfg);
        n.roRollos.forEach(r => { if (namen[r.id]) r.name = namen[r.id]; else if (r.terrasse && /^Rollo \d+$/.test(r.name)) r.name += ' Terrasse'; });
    }
    if (q.bad) {
        n.roTasterAn = true;
        n.roAussenTaster = m(q.bad, /SCHALTER\s*=\s*'([^']+)'/) || ''; n.roAussenCover = m(q.bad, /COVER\s*=\s*'([^']+)'/) || ''; n.roAussenWert = m(q.bad, /WERT\s*=\s*'([^']+)'/) || '';
        n.roZbTaster = m(q.bad, /'([^']+)\.open',\s*val:\s*true/) || '';
        n.roZbCover = m(q.bad, /setState\('([^']+)\.position'/) || '';
        const p = [...q.bad.matchAll(/\.position',\s*(\d+)\)/g)].map(x => Number(x[1])); if (p.length >= 2) { n.roZbAuf = p[0]; n.roZbZu = p[1]; }
        const l = m(q.bad, /move = false;\s*timer_laufzeit = null;\s*\},\s*(\d+)\)/); if (l) n.roZbLaufSek = Number(l) / 1000;
    }
    if (q.markise) {
        n.roMarkiseAn = true;
        n.roMarkiseCover = m(q.markise, /shellyBase\s*=\s*'([^']+)'/) || '';
        n.roMarkiseTaster = (m(q.markise, /const zb\s*=\s*'([^']+)'/) || '').replace(/\.$/, '');
        n.roMarkiseFenster = m(q.markise, /idFensterSensor\s*=\s*'([^']+)'/) || '';
        const v = m(q.markise, /idVolantStatus\s*=\s*'([^']+)'/); if (v) n.roMarkiseVolant = v;
        const f = m(q.markise, /FAHRZEIT_MAX_S\s*=\s*(\d+)/); if (f) n.roMarkiseMaxSek = Number(f);
    }
    return n;
}

module.exports = { Rollos, rollosAusScripten, rolloNamen };
