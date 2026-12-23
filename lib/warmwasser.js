'use strict';
/*
 * Warmwasser – Schritt 4b (vorher Script „Warmwasser.Boost“)
 *  BOOST: Knopf → Soll sichern, Soll 49 °C, Zeitprogramm 00:00–24:00; Ladepumpe aus → Soll zurück + Saison-Zeitprogramm
 *  LEGIONELLENSCHUTZ: wöchentlich (Winter Nacht So→Mo, Sommer So) vor der normalen Ladezeit, per Knopf, nach Urlaubsende;
 *                     60 °C, danach Zirkulation spülen
 *  ABSICHERUNGEN: Greifer (Pumpe läuft nicht an), Notbremse, Pumpe muss 60 s am Stück aus sein,
 *                 Splitter wieder online → hängengebliebenes Soll zurück, Neustart mitten im Lauf
 * Probebetrieb: Knöpfe und Schalter werden aus den bisherigen Datenpunkten gelesen, die eigenen Merker liegen unter
 * smarthome-dashboard.<inst>.probe.Warmwasser; an die Therme wird NICHTS gesendet – nur „Probe: würde …“ im Log.
 */
const { Basis, zahl } = require('./basis');
const TAGE = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
const WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

class Warmwasser extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Warmwasser');
        this.probe = cfg.wwProbe !== false;
        const live = (cfg.wwPrefix || '0_userdata.0.Warmwasser').replace(/\.$/, '');
        const M = this.probe ? `${adapter.namespace}.probe.Warmwasser` : live;
        const v = `${cfg.wwMqtt || 'mqtt.1'}.${cfg.wwTopic || 'vito'}`;
        this.live = live; this.M = M;
        this.dp = {
            boost: live + '.Warmwasseraufheizen', urlaub: live + '.Warmwasser_Urlaub', legKnopf: live + '.Legionellen', legAuto: live + '.LegionellenAuto',
            gesichert: M + '.WarmwassertemperaturSollwert', aktiv: M + '.BoostAktiv', modus: M + '.BoostModus', winter: M + '.Winterzeit', sommer: M + '.Sommerzeit',
            legLetzte: M + '.LegionellenLetzte', legAktiv: M + '.LegionellenAktiv', legPlan: M + '.LegionellenPlan',
            soll: v + '.ww_soll', pumpe: v + '.ww_speicherladepumpe', ist: v + '.ww_temperatur', lwt: v + '.LWT',
            zirk: cfg.wwZirkulation || '',
        };
        this.mqtt = cfg.wwMqtt || 'mqtt.1'; this.topic = cfg.wwTopic || 'vito';
        this.c = {
            normal: zahl(cfg.wwNormal, 46), boost: zahl(cfg.wwBoost, 49), urlaub: zahl(cfg.wwUrlaub, 10), leg: zahl(cfg.wwLeg, 60),
            legTagW: zahl(cfg.wwLegTagWinter, 1), legTagS: zahl(cfg.wwLegTagSommer, 0), vorW: zahl(cfg.wwLegVorlaufWinter, 300), vorS: zahl(cfg.wwLegVorlaufSommer, 60),
            zirkMin: zahl(cfg.wwLegZirkMin, 20), greifer: { boost: zahl(cfg.wwGreiferBoost, 5), legionellen: zahl(cfg.wwGreiferLeg, 10) },
            max: { boost: zahl(cfg.wwMaxBoost, 120), legionellen: zahl(cfg.wwMaxLeg, 180) }, pumpeAus: zahl(cfg.wwPumpeAusSek, 60),
            zpBoost: '00:00-24:00', zpWinter: cfg.wwZpWinter || '08:00-08:30', zpSommer: cfg.wwZpSommer || '16:00-16:30',
            winterMonate: String(cfg.wwWinterMonate || '1, 2, 10, 11, 12').split(/[,;\s]+/).map(Number).filter(Boolean),
            pruefSek: zahl(cfg._wwPruefSek, 10), takt: zahl(cfg._wwTakt, 1),   // Takt < 1 nur für Tests (Zeiten schneller)
        };
        this.t = {};   // greifer, max, pumpeAus
    }
    ms(min) { return min * 60000 * this.c.takt; }

    // ---------- Lesen ----------
    zahlV(id) { const v = parseFloat(this.val(id)); return isNaN(v) ? null : v; }
    wahr(id) { const v = this.val(id); return v === true || v === 'true' || v === 1; }
    pumpeAn() { const v = this.val(this.dp.pumpe); if (v == null) return false; const s = String(v).toLowerCase().trim(); return s === 'on' || s === 'true' || s === '1'; }
    splitterOnline() { return String(this.val(this.dp.lwt) || '').toLowerCase() === 'online'; }
    aktiv() { return this.wahr(this.dp.aktiv); }
    modus() { return this.val(this.dp.modus) === 'legionellen' ? 'legionellen' : 'boost'; }
    winter() { return this.wahr(this.dp.winter); }
    timerStopp() { ['greifer', 'max', 'pumpeAus'].forEach(k => { if (this.t[k]) { clearTimeout(this.t[k]); this.t[k] = null; } }); }

    // ---------- Schreiben (Therme) ----------
    vitoSet(name, wert) { this.a.sendTo(this.mqtt, 'sendMessage2Client', { topic: this.topic + '/' + name + '/set', message: String(wert), retain: false }); }
    setzeWwSoll(temp) {
        if (this.probe) return this.log(`Probe: würde das Warmwasser-Soll auf ${temp} °C stellen`);
        this.vitoSet('ww_soll', temp);
        this.nachher(() => { const ist = this.zahlV(this.dp.soll); if (ist !== temp) this.log(`WW-Soll sollte ${temp} °C sein, Therme meldet ${ist} °C – Splitter prüfen!`, 'warn'); }, this.c.pruefSek * 1000);
    }
    setzeZeitprogramm(text) {
        if (this.probe) return this.log(`Probe: würde das Warmwasser-Zeitprogramm auf ${text} stellen`);
        TAGE.forEach((tag, i) => this.nachher(() => this.vitoSet('ww_zeit_' + tag, text), i * 1500 * this.c.takt));
    }
    knopfAus(id) { if (!this.probe && this.wahr(id)) this.setze(id, false); }
    saisonProfil() { this.setzeZeitprogramm(this.winter() ? this.c.zpWinter : this.c.zpSommer); }
    gesichertesSoll() { let r = this.zahlV(this.dp.gesichert); if (r === null || r >= this.c.boost || r < 30) r = this.c.normal; return r; }

    // ---------- Saison (nach Kalendermonat) ----------
    async heizperiode() {
        const w = this.c.winterMonate.includes(new Date().getMonth() + 1), alt = this.val(this.dp.winter);
        await this.setze(this.dp.winter, w, { type: 'boolean', role: 'indicator', name: 'Winterzeit (Okt–Feb)' });
        await this.setze(this.dp.sommer, !w, { type: 'boolean', role: 'indicator', name: 'Sommerzeit (Mär–Sep)' });
        if (alt !== w) {
            this.log('Saison: ' + (w ? 'WINTERZEIT' : 'SOMMERZEIT'));
            this.planSchreiben();
            if (alt != null && !this.aktiv() && !this.wahr(this.dp.urlaub)) this.saisonProfil();
        }
    }
    legStart(zp, vorlauf) { const m = /^(\d{1,2}):(\d{2})/.exec(zp); let min = (m ? +m[1] * 60 + +m[2] : 780) - vorlauf; if (min < 0) min += 1440; return { h: Math.floor(min / 60), m: min % 60 }; }
    planSchreiben() {
        const w = this.winter(), t = w ? this.legStart(this.c.zpWinter, this.c.vorW) : this.legStart(this.c.zpSommer, this.c.vorS), z = n => String(n).padStart(2, '0');
        this.setze(this.dp.legPlan, WT[w ? this.c.legTagW : this.c.legTagS] + ' ' + z(t.h) + ':' + z(t.m), { type: 'string', role: 'text', name: 'Legionellenschutz geplant' });
    }

    // ---------- Zirkulation spülen ----------
    zirkulationSpuelen() {
        if (this.probe) return this.log(`Probe: würde die Zirkulation ${this.c.zirkMin} Min einschalten`);
        if (this.zirkModul) return this.zirkModul.starten('Legionellenschutz', this.c.zirkMin, false, true);
        if (!this.dp.zirk) return this.log('Zirkulation: kein Datenpunkt eingetragen', 'warn');
        this.schalte(this.dp.zirk, true);
        this.nachher(() => this.schalte(this.dp.zirk, false), this.ms(this.c.zirkMin));
        this.log(`Legionellenschutz: Zirkulation für ${this.c.zirkMin} Min eingeschaltet`);
    }

    // ---------- Ende ----------
    async normalisieren(grund) {
        const warLeg = this.modus() === 'legionellen';
        this.timerStopp();
        this.knopfAus(this.dp.boost); this.knopfAus(this.dp.legKnopf);
        if (warLeg) {
            const ist = this.zahlV(this.dp.ist);
            if (ist !== null && ist >= this.c.leg - 3) {
                await this.setze(this.dp.legLetzte, Date.now(), { type: 'number', role: 'value.time', name: 'Legionellenschutz zuletzt erfolgreich' });
                this.log(`Legionellenschutz erfolgreich: Speicher ${ist} °C`);
                this.zirkulationSpuelen();
            } else this.log(`Legionellenschutz NICHT erreicht (Speicher ${ist} °C, Ziel ${this.c.leg} °C) – ${grund}`, 'warn');
        }
        const r = this.gesichertesSoll();
        this.setzeWwSoll(r);
        this.nachher(() => this.saisonProfil(), 2000 * this.c.takt);
        await this.setze(this.dp.aktiv, false); await this.setze(this.dp.legAktiv, false); await this.setze(this.dp.modus, 'boost');
        this.log(`${warLeg ? 'Legionellenschutz' : 'Warmwasser-Boost'} beendet (${grund}). Soll zurück auf ${r} °C`);
    }
    starteTimer(m) {
        this.timerStopp();
        this.t.max = this.nachher(() => { this.t.max = null; if (this.aktiv()) this.normalisieren(`Notbremse nach ${this.c.max[m]} Min`); }, this.ms(this.c.max[m]));
        if (!this.pumpeAn()) this.t.greifer = this.nachher(() => {
            this.t.greifer = null;
            if (this.aktiv() && !this.pumpeAn()) { this.log(`Sicherheits-Greifer: Ladepumpe nach ${this.c.greifer[m]} Min nicht angelaufen – breche ab`, 'warn'); this.normalisieren('Ladepumpe nicht angelaufen'); }
        }, this.ms(this.c.greifer[m]));
    }

    // ---------- Start ----------
    async starte(m, ausloeser) {
        if (this.wahr(this.dp.urlaub)) { this.log(`${ausloeser} abgelehnt: Urlaubsmodus aktiv`, 'warn'); return false; }
        if (!this.splitterOnline()) { this.log(`${ausloeser} abgelehnt: Optolink-Splitter nicht online`, 'warn'); return false; }
        if (this.aktiv()) {
            if (m === 'legionellen' && this.modus() === 'boost') this.log('Laufender Boost wird zum Legionellenschutz hochgestuft');
            else { this.log(`${ausloeser}: läuft bereits (${this.modus()}), ignoriert`); return false; }
        } else {
            const soll = this.zahlV(this.dp.soll);
            await this.setze(this.dp.gesichert, soll !== null && soll < this.c.boost && soll >= 30 ? soll : this.c.normal, { type: 'number', role: 'value.temperature', unit: '°C', name: 'gesichertes Warmwasser-Soll' });
        }
        const ziel = m === 'legionellen' ? this.c.leg : this.c.boost;
        await this.setze(this.dp.modus, m); await this.setze(this.dp.aktiv, true); await this.setze(this.dp.legAktiv, m === 'legionellen');
        this.setzeWwSoll(ziel);
        this.nachher(() => this.setzeZeitprogramm(this.c.zpBoost), 2000 * this.c.takt);
        this.starteTimer(m);
        this.log(`${m === 'legionellen' ? 'Legionellenschutz' : 'Warmwasser-Boost'} gestartet (${ausloeser}), Ziel ${ziel} °C`);
        return true;
    }

    // ---------- Ereignisse ----------
    pumpeGeaendert() {
        if (!this.aktiv()) return;
        if (this.pumpeAn()) {
            if (this.t.greifer) { clearTimeout(this.t.greifer); this.t.greifer = null; }
            if (this.t.pumpeAus) { clearTimeout(this.t.pumpeAus); this.t.pumpeAus = null; }
            this.knopfAus(this.dp.boost);
        } else if (!this.t.pumpeAus) {
            this.t.pumpeAus = this.nachher(() => { this.t.pumpeAus = null; if (this.aktiv() && !this.pumpeAn()) this.normalisieren('Speicherladepumpe aus'); }, this.c.pumpeAus * 1000 * this.c.takt);
        }
    }
    async urlaubGeaendert(an) {
        if (an) {
            this.timerStopp(); this.knopfAus(this.dp.boost);
            await this.setze(this.dp.aktiv, false); await this.setze(this.dp.legAktiv, false); await this.setze(this.dp.modus, 'boost');
            this.setzeWwSoll(this.c.urlaub);
            this.log(`Urlaubsmodus AKTIVIERT – Warmwasser auf ${this.c.urlaub} °C`);
        } else {
            const r = this.gesichertesSoll();
            this.setzeWwSoll(r);
            this.nachher(() => this.saisonProfil(), 2000 * this.c.takt);
            this.log(`Urlaubsmodus BEENDET – zurück auf ${r} °C`);
            if (this.wahr(this.dp.legAuto)) this.nachher(() => this.starte('legionellen', 'Urlaubsende'), 30000 * this.c.takt);
        }
    }
    aufraeumen() {
        const soll = this.zahlV(this.dp.soll);
        if (this.aktiv()) {
            const m = this.modus(), ziel = m === 'legionellen' ? this.c.leg : this.c.boost, ist = this.zahlV(this.dp.ist);
            this.log(`Start während ${m} – überwache weiter`);
            this.t.max = this.nachher(() => { this.t.max = null; if (this.aktiv()) this.normalisieren(`Notbremse nach ${this.c.max[m]} Min`); }, this.ms(this.c.max[m]));
            if (this.pumpeAn()) return;
            if (ist !== null && ist >= ziel - 3) return this.normalisieren('war beim Start schon fertig');
            this.log(`Ladepumpe noch nicht angelaufen (Speicher ${ist} °C) – Sicherheits-Greifer neu gestartet`);
            this.t.greifer = this.nachher(() => { this.t.greifer = null; if (this.aktiv() && !this.pumpeAn()) this.normalisieren('Ladepumpe nach Start nicht angelaufen'); }, this.ms(this.c.greifer[m]));
        } else if (soll !== null && soll >= this.c.boost && !this.wahr(this.dp.urlaub)) {
            this.normalisieren(`Soll stand ohne laufenden Boost auf ${soll} °C`);
        }
    }

    async start() {
        const D = this.dp;
        for (const m of [this.live + '.*', this.M + '.*', D.soll, D.pumpe, D.ist, D.lwt]) await this.abo(m);
        if (!this.probe) {   // Knöpfe/Schalter anlegen, falls es sie noch nicht gibt (sonst legte sie das Script an)
            await this.a.setForeignObjectNotExistsAsync(D.legKnopf, { type: 'state', common: { name: 'Legionellenschutz jetzt starten', type: 'boolean', role: 'button', read: true, write: true, def: false }, native: {} });
            await this.a.setForeignObjectNotExistsAsync(D.legAuto, { type: 'state', common: { name: 'Legionellenschutz wöchentlich', type: 'boolean', role: 'switch', read: true, write: true, def: true }, native: {} });
            if (this.val(D.legAuto) == null) await this.a.setForeignStateAsync(D.legAuto, true, true);
        }
        if (this.val(D.modus) == null) await this.setze(D.modus, 'boost', { type: 'string', role: 'text', name: 'Art des laufenden Aufheizens' });
        if (this.val(D.aktiv) == null) await this.setze(D.aktiv, false, { type: 'boolean', role: 'indicator', name: 'Warmwasser-Boost läuft (Merker)' });
        if (this.val(D.legAktiv) == null) await this.setze(D.legAktiv, false, { type: 'boolean', role: 'indicator', name: 'Legionellenschutz läuft' });
        await this.heizperiode();
        this.planSchreiben();

        this.on(D.boost, o => {
            if (o.oldState && o.oldState.val === o.state.val) return;
            if (o.state.val === true) this.starte('boost', 'Boost-Knopf').then(ok => { if (!ok || this.pumpeAn()) this.knopfAus(D.boost); });
            else if (o.state.val === false && !o.state.ack && this.aktiv() && this.modus() === 'boost') this.normalisieren('von Hand abgebrochen');
        });
        this.on(D.legKnopf, o => { if (o.state.val === true && !o.state.ack) { this.starte('legionellen', 'Legionellen-Knopf'); this.knopfAus(D.legKnopf); } });
        this.on(D.pumpe, o => { if (o.state.val != null && (!o.oldState || o.oldState.val !== o.state.val)) this.pumpeGeaendert(); });
        this.on(D.urlaub, o => { if (o.state.val != null && (!o.oldState || o.oldState.val !== o.state.val)) this.urlaubGeaendert(o.state.val === true || o.state.val === 'true'); });
        this.on(D.lwt, o => {
            if (String(o.state.val).toLowerCase() !== 'online' || (o.oldState && o.oldState.val === o.state.val)) return;
            this.nachher(() => {
                const soll = this.zahlV(D.soll);
                if (!this.aktiv() && !this.wahr(D.urlaub) && soll !== null && soll >= this.c.boost) {
                    this.log(`Splitter wieder online, Soll steht noch auf ${soll} °C ohne laufenden Lauf – stelle zurück`, 'warn');
                    this.normalisieren('nach Splitter-Ausfall nachgeholt');
                }
            }, 15000 * this.c.takt);
        });
        // Zeitplan: Monatswechsel → Saison; wöchentlicher Legionellenschutz
        const lw = this.legStart(this.c.zpWinter, this.c.vorW), ls = this.legStart(this.c.zpSommer, this.c.vorS);
        this.minutenTakt((h, m, wt, d) => {
            if (h === 0 && m === 0 && d.getDate() === 1) this.heizperiode();
            for (const [w, t, tag] of [[true, lw, this.c.legTagW], [false, ls, this.c.legTagS]]) {
                if (wt !== tag || h !== t.h || m !== t.m || this.winter() !== w) continue;
                if (!this.wahr(D.legAuto)) this.log('Legionellenschutz (wöchentlich) ist abgeschaltet');
                else this.starte('legionellen', 'Wochenplan (' + (w ? 'Winter' : 'Sommer') + ')');
            }
        });
        if (this.probe) this.alle(() => this.vergleichen([['Boost aktiv', D.aktiv, this.live + '.BoostAktiv'], ['Modus', D.modus, this.live + '.BoostModus'],
            ['Legionellen-Plan', D.legPlan, this.live + '.LegionellenPlan']], `${this.a.namespace}.probe.Warmwasser_Vergleich`), 30000);
        this.nachher(() => this.aufraeumen(), 3000 * this.c.takt);
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (sendet nichts an die Therme, Merker unter ' + this.M + ')' : ''} · Saison ${this.winter() ? 'Winter' : 'Sommer'} · Legionellen ${this.val(D.legPlan)} · Soll ${this.val(D.soll)} °C, Speicher ${this.val(D.ist)} °C`);
        return true;
    }
}

/** Einstellungen aus dem Script „Warmwasser.Boost“ */
function warmwasserAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const z = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(\\d+)`).exec(src); return m ? Number(m[1]) : undefined; };
    const o = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*\\{([^}]*)\\}`).exec(src); if (!m) return {}; const r = {}; (m[1].match(/(\w+)\s*:\s*(\d+)/g) || []).forEach(x => { const [k, v] = x.split(':'); r[k.trim()] = Number(v); }); return r; };
    const n = {}, set = (k, v) => { if (v !== undefined && !(typeof v === 'number' && isNaN(v))) n[k] = v; };
    const b = s('dpBoostTrigger'); if (b) n.wwPrefix = b.replace(/\.[^.]+$/, '');
    set('wwZirkulation', s('dpZirkulation')); set('wwMqtt', s('MQTT_INSTANZ')); set('wwTopic', s('MQTT_TOPIC'));
    set('wwNormal', z('NORMAL_TEMP')); set('wwBoost', z('BOOST_TEMP')); set('wwUrlaub', z('URLAUB_TEMP')); set('wwLeg', z('LEG_TEMP'));
    const tag = o('LEG_TAG'), vor = o('LEG_VORLAUF_MIN'), gr = o('GREIFER_MIN'), mx = o('MAX_MIN');
    set('wwLegTagWinter', tag.winter); set('wwLegTagSommer', tag.sommer); set('wwLegVorlaufWinter', vor.winter); set('wwLegVorlaufSommer', vor.sommer);
    set('wwGreiferBoost', gr.boost); set('wwGreiferLeg', gr.legionellen); set('wwMaxBoost', mx.boost); set('wwMaxLeg', mx.legionellen);
    set('wwLegZirkMin', z('LEG_ZIRK_MIN')); set('wwPumpeAusSek', z('PUMPE_AUS_SEK')); set('wwZpWinter', s('ZP_WINTER')); set('wwZpSommer', s('ZP_SOMMER'));
    const wm = /includes\(monat\)|\[([\d,\s]+)\]\.includes\(monat\)/.exec(src); if (wm && wm[1]) n.wwWinterMonate = wm[1].split(',').map(x => x.trim()).join(', ');
    return n;
}
module.exports = { Warmwasser, warmwasserAusScript };
