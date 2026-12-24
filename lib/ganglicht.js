'use strict';
/**
 * Gang-Licht mit Präsenzmelder (ersetzt das Script „Lichtschaltung_Gang_1__OG“)
 *  • nachts bei Präsenz ein (gedimmt), ohne Präsenz nach kurzer Nachlaufzeit aus
 *  • Wandschalter / Dashboard EIN = Handbetrieb (Automatik aus, heller), AUS = Automatik wieder an
 *  • NEU: Licht aus – egal auf welchem Weg (App, Alexa, Watchdog …) – heißt immer: Automatik wieder an
 *  • NEU: Handbetrieb vergessen? Nach X Min ohne Präsenz Licht aus und Automatik an
 *  • NEU: wird es Nacht, während jemand da ist, geht das Licht trotzdem an
 *  • Befehle an den Shelly werden kontrolliert und bis zu zweimal wiederholt; Helligkeit vor dem Einschalten (kein Aufblitzen)
 *  • Datenpunkt „Automatik“ (true/false) für das Dashboard
 */
const { Basis, zahl } = require('./basis');

const an = v => v === true || v === 1 || /^(true|1|on)$/i.test(String(v == null ? '' : v).trim());

class Ganglicht extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Gang-Licht');
        this.probe = cfg.glProbe !== false;
        const S = (cfg.glShelly || '').replace(/\.$/, '');
        const jarvis = cfg.glJarvis || '';
        this.dp = {
            praesenz: cfg.glPraesenz || '', nacht: cfg.glNacht || '0_userdata.0.Nachtcheck', jarvis,
            taster: S + '.Input0.Status', schalter: S + '.Light0.Switch', hell: S + '.Light0.Brightness',
            auto: this.probe ? `${adapter.namespace}.probe.Ganglicht.Automatik` : (jarvis ? jarvis.replace(/[^.]+$/, 'Automatik') : `${adapter.namespace}.ganglicht.Automatik`),
        };
        const t = zahl(cfg._glTakt, 1);
        this.c = { nachtProz: zahl(cfg.glNachtProzent, 8), handProz: zahl(cfg.glHandProzent, 50), nachlauf: zahl(cfg.glNachlaufSek, 5) * 1000 * t,
            handMin: zahl(cfg.glHandRueckMin, 30) * 60000 * t, kontrolle: 2500 * t, vorlauf: 200 * t, takt: t };
        this.z = { auto: true, auftrag: null, nr: 0, sperre: false, ohneSeit: 0, eigenTs: 0, wdTs: 0, wdVersuch: 0 };
    }

    async start() {
        if (!this.dp.praesenz || !this.dp.schalter.startsWith('shelly')) { this.log('Präsenzmelder oder Shelly-Dimmer nicht eingetragen', 'error'); return false; }
        for (const id of [this.dp.praesenz, this.dp.nacht, this.dp.taster, this.dp.schalter, this.dp.hell, this.dp.jarvis].filter(Boolean)) await this.abo(id);
        if (!this.da.has(this.dp.schalter)) this.log(`Shelly-Datenpunkt ${this.dp.schalter} nicht gefunden – Instanz prüfen`, 'warn');
        this.on(this.dp.praesenz, o => this.praesenz(an(o.state.val)));
        this.on(this.dp.nacht, o => { if (an(o.state.val) && this.z.auto && an(this.val(this.dp.praesenz)) && !an(this.val(this.dp.schalter))) this.schalten(true, 'Nacht beginnt, jemand ist da', this.c.nachtProz); });
        this.on(this.dp.taster, () => this.taster());
        if (this.dp.jarvis) this.on(this.dp.jarvis, o => { if (!o.state.ack) this.jarvis(an(o.state.val)); });
        this.on(this.dp.schalter, o => this.rueckmeldung(o.state));
        await this.autoSetzen(true, null);
        const ist = this.val(this.dp.schalter);
        if (ist != null) await this.jarvisSync(an(ist));
        this.alle(() => this.waechter(), 2000 * this.c.takt);
        this.log(`gestartet${this.probe ? ' (Probebetrieb – schaltet nicht)' : ''}: nachts ${this.c.nachtProz} %, von Hand ${this.c.handProz} %, Handbetrieb endet nach ${Math.round(this.c.handMin / 60000 / this.c.takt)} Min ohne Präsenz`);
        return true;
    }

    async autoSetzen(v, grund) {
        if (this.z.auto !== v && grund) this.log(`${v ? 'Automatik wieder an' : 'Handbetrieb'} (${grund})`);
        this.z.auto = v; this.z.ohneSeit = 0;
        await this.setze(this.dp.auto, v, { type: 'boolean', role: 'indicator', name: 'Gang-Licht: Automatik aktiv (false = von Hand geschaltet)' });
    }
    async jarvisSync(v) {
        if (!this.dp.jarvis || this.probe) return;
        const s = this.getState(this.dp.jarvis);
        if (!s || an(s.val) !== v) await this.setze(this.dp.jarvis, v);
    }

    // ---------- Befehle an den Shelly ----------
    schalten(soll, grund, hell = null) {
        const a = { nr: ++this.z.nr, soll, grund, hell, versuch: 0 };
        this.z.auftrag = a; this.versuch(a);
    }
    versuch(a) {
        if (this.z.auftrag !== a) return;
        a.versuch++; this.z.eigenTs = Date.now();
        if (this.probe) { const m = `Probe: würde Licht ${a.soll ? 'EIN' + (a.hell != null ? ' (' + a.hell + ' %)' : '') : 'AUS'} schalten (${a.grund})`; if (m !== this.z.probeLog) { this.z.probeLog = m; this.log(m); } this.z.auftrag = null; return; }
        this.log(`Licht ${a.soll ? 'EIN' + (a.hell != null ? ' ' + a.hell + ' %' : '') : 'AUS'} (${a.grund}${a.versuch > 1 ? ', Versuch ' + a.versuch : ''})`);
        this.jarvisSync(a.soll);
        if (a.soll && a.hell != null) {
            const schonAn = an(this.val(this.dp.schalter));
            this.schalte(this.dp.hell, a.hell);
            if (schonAn) this.schalte(this.dp.schalter, true); else this.nachher(() => { if (this.z.auftrag === a) this.schalte(this.dp.schalter, true); }, this.c.vorlauf);
        } else this.schalte(this.dp.schalter, a.soll);
        this.nachher(() => {
            if (this.z.auftrag !== a) return;
            const ist = this.getState(this.dp.schalter);
            if (ist && ist.ack && an(ist.val) === a.soll) { this.z.auftrag = null; return; }
            if (a.versuch <= 2) { this.log('Shelly hat nicht geschaltet – neuer Versuch', 'warn'); return this.versuch(a); }
            this.log(`Shelly reagiert nicht (Licht soll ${a.soll ? 'an' : 'aus'} sein) – bitte Dimmer/Instanz prüfen`, 'warn');
            this.z.auftrag = null; if (ist) this.jarvisSync(an(ist.val));
        }, this.c.kontrolle);
    }

    // ---------- Ereignisse ----------
    praesenz(da) {
        clearTimeout(this.ausTimer); this.ausTimer = null;
        if (da) { this.z.ohneSeit = 0; this.z.wdTs = 0;
            if (this.z.auto && an(this.val(this.dp.nacht)) && !an(this.val(this.dp.schalter))) this.schalten(true, 'Präsenz', this.c.nachtProz);
            return; }
        this.z.ohneSeit = Date.now();
        if (!this.z.auto) return;
        this.ausTimer = this.nachher(() => {
            this.ausTimer = null;
            if (this.z.auto && !an(this.val(this.dp.praesenz)) && an(this.val(this.dp.schalter))) this.schalten(false, 'keine Präsenz');
        }, this.c.nachlauf + 300 * this.c.takt);
    }
    taster() {
        if (this.z.sperre) return;
        this.z.sperre = true; this.nachher(() => { this.z.sperre = false; }, 600 * this.c.takt);
        clearTimeout(this.ausTimer); this.ausTimer = null;
        // Der Shelly schaltet beim Wandschalter selbst – kurz warten und den Zustand übernehmen
        this.nachher(async () => {
            const ist = an(this.val(this.dp.schalter)); this.z.eigenTs = Date.now();
            await this.jarvisSync(ist);
            if (ist) { await this.autoSetzen(false, 'Wandschalter EIN'); if (!this.probe) this.schalte(this.dp.hell, this.c.handProz); }
            else await this.autoSetzen(true, 'Wandschalter AUS');
        }, this.c.vorlauf);
    }
    async jarvis(v) {
        clearTimeout(this.ausTimer); this.ausTimer = null;
        if (v) { await this.autoSetzen(false, 'Dashboard EIN'); this.z.sperre = true; this.nachher(() => { this.z.sperre = false; }, 600 * this.c.takt); this.schalten(true, 'Dashboard EIN', this.c.handProz); }
        else { await this.autoSetzen(true, 'Dashboard AUS'); this.schalten(false, 'Dashboard AUS'); }
    }
    async rueckmeldung(st) {
        if (!st || !st.ack || this.z.auftrag || this.z.sperre) return;
        const v = an(st.val);
        await this.jarvisSync(v);
        // Licht aus – egal auf welchem Weg: Automatik wieder an (verhindert den „vergessenen“ Handbetrieb)
        if (!v && !this.z.auto) await this.autoSetzen(true, 'Licht wurde ausgeschaltet');
    }
    waechter() {
        const da = an(this.val(this.dp.praesenz)), licht = an(this.val(this.dp.schalter)), jetzt = Date.now();
        if (!this.z.auto) {
            // Handbetrieb vergessen: lange niemand da → aus und Automatik an
            if (!da && this.z.ohneSeit && jetzt - this.z.ohneSeit >= this.c.handMin) {
                this.autoSetzen(true, `${Math.round(this.c.handMin / 60000 / this.c.takt)} Min niemand im Gang`);
                if (licht) this.schalten(false, 'Handbetrieb beendet – niemand mehr da');
            }
            if (da) this.z.ohneSeit = 0; else if (!this.z.ohneSeit) this.z.ohneSeit = jetzt;
            return;
        }
        // Sicherheit: Automatik, niemand da, Licht brennt seit 7 s → aus
        if (da || !licht || this.z.auftrag) { this.z.wdTs = 0; return; }
        if (!this.z.wdTs) { this.z.wdTs = jetzt; return; }
        if (jetzt - this.z.wdTs >= 7000 * this.c.takt && jetzt - this.z.wdVersuch >= 10000 * this.c.takt) { this.z.wdVersuch = jetzt; this.schalten(false, 'Sicherheitsabschaltung – niemand da'); }
    }
}

/** Einstellungen aus dem Script „Lichtschaltung_Gang_1__OG“ lesen */
function ganglichtAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*['"]([^'"]+)['"]`).exec(src || ''); return m ? m[1] : undefined; };
    const n = {};
    if (s('idPresence')) n.glPraesenz = s('idPresence');
    if (s('idNachtcheck')) n.glNacht = s('idNachtcheck');
    if (s('idJarvis')) n.glJarvis = s('idJarvis');
    if (s('SHELLY_PREFIX')) n.glShelly = s('SHELLY_PREFIX');
    const nacht = /Licht EIN mit (\d+)\s*%/.exec(src || ''); if (nacht) n.glNachtProzent = Number(nacht[1]);
    const nl = /LICHT_AUS_ZEIT\s*=\s*(\d+)/.exec(src || ''); if (nl) n.glNachlaufSek = Math.round(Number(nl[1]) / 1000);
    return n;
}

module.exports = { Ganglicht, ganglichtAusScript };
