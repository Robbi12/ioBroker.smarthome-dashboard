'use strict';
/*
 * Heizung Sommer/Winter – Schritt 4a (vorher Script „Heizung_Sommer_Winterbetrieb“)
 *  Sommer (Schalter true):  alle tado-Räume AUS + Therme „Nur Warmwasser“
 *  Winter (Schalter false): tado-Overlays löschen (Zeitpläne gelten) + Therme „Heizen + Warmwasser“
 * Die Therme wird über den Optolink-Splitter (MQTT) gestellt und danach geprüft (bis zu 3 Versuche).
 * Probebetrieb: schaltet nichts, schreibt nur ins Log, was passieren würde.
 */
const { Basis, zahl } = require('./basis');
const BA_TEXT = { 0: 'Abschaltbetrieb', 1: 'Nur Warmwasser', 2: 'Heizen + Warmwasser', 3: 'Dauernd reduziert', 4: 'Dauernd normal' };

class SommerWinter extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Sommer/Winter');
        this.probe = cfg.heizProbe !== false;
        this.c = {
            schalter: cfg.heizSchalter || '0_userdata.0.Heizung.Sommer-/Winterbetrieb',
            mqtt: cfg.heizMqtt || 'mqtt.1', topic: cfg.heizTopic || 'vito',
            ba: cfg.heizBetriebsart || 'mqtt.1.vito.hk1_betriebsart', splitter: cfg.heizSplitter || 'mqtt.1.vito.LWT',
            sommer: zahl(cfg.heizBaSommer, 1), winter: zahl(cfg.heizBaWinter, 2),
            tado: (cfg.heizTado || '').replace(/\.$/, ''),
            raeume: String(cfg.heizRaeume || '').split(/[,;\s]+/).filter(Boolean),
            pruefSek: zahl(cfg._heizPruefSek, 30),
        };
    }
    splitterOnline() { return String(this.val(this.c.splitter) || '').toLowerCase() === 'online'; }
    thermeSetzen(wert, versuch = 1) {
        const C = this.c;
        if (!this.splitterOnline()) { this.log(`Optolink-Splitter nicht online – Therme kann nicht auf "${BA_TEXT[wert]}" gestellt werden.`, 'warn'); return; }
        this.a.sendTo(C.mqtt, 'sendMessage2Client', { topic: C.topic + '/hk1_betriebsart/set', message: String(wert), retain: false });
        if (versuch === 1) this.log(`Therme wird auf "${BA_TEXT[wert]}" gestellt.`);
        this.nachher(() => {
            const ist = Number(this.val(C.ba));
            if (ist === wert) return this.log(`Therme meldet "${BA_TEXT[wert]}" ✓`);
            if (versuch < 3) return this.thermeSetzen(wert, versuch + 1);
            this.log(`Therme meldet weiterhin "${BA_TEXT[ist] || this.val(C.ba)}" statt "${BA_TEXT[wert]}". Darf der Optolink-Splitter hk1_betriebsart schreiben?`, 'warn');
        }, C.pruefSek * 1000);
    }
    umschalten(sommer) {
        const C = this.c, R = C.tado && C.raeume.length;
        if (this.probe) {
            this.log(`Probe: ${sommer ? 'Sommerbetrieb' : 'Winterbetrieb'} – würde ${R ? (sommer ? 'tado-Räume ' + C.raeume.join(', ') + ' AUS schalten' : 'tado-Overlays der Räume ' + C.raeume.join(', ') + ' löschen') + ' und ' : ''}die Therme auf "${BA_TEXT[sommer ? C.sommer : C.winter]}" stellen (Splitter ${this.splitterOnline() ? 'online' : 'NICHT online'})`);
            return;
        }
        this.log(sommer ? 'Sommerbetrieb aktiviert – Räume werden abgeschaltet …' : 'Winterbetrieb aktiviert – Overlays werden gelöscht …');
        if (R) C.raeume.forEach((r, i) => this.nachher(() => sommer ? this.schalte(`${C.tado}.${r}.setting.power`, 'OFF') : this.schalte(`${C.tado}.${r}.overlayClearZone`, true), i * 2000));
        this.thermeSetzen(sommer ? C.sommer : C.winter);
    }
    async start() {
        const C = this.c;
        await this.abo(C.schalter); await this.abo(C.ba); await this.abo(C.splitter);
        this.on(C.schalter, o => {
            if (o.oldState && o.oldState.val === o.state.val) return;
            this.umschalten(o.state.val === true || o.state.val === 'true' || o.state.val === 1);
        });
        const s = this.val(C.schalter);
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schaltet nichts)' : ''} · Schalter ${C.schalter} = ${s === true ? 'Sommer' : s === false ? 'Winter' : '?'} · Therme ${BA_TEXT[Number(this.val(C.ba))] || '?'} · ${C.raeume.length} tado-Räume`);
        return true;
    }
}

/** Einstellungen aus dem Script „Heizung_Sommer_Winterbetrieb“ */
function heizungAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const z = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(\\d+)`).exec(src); return m ? Number(m[1]) : undefined; };
    const n = {}, set = (k, v) => { if (v !== undefined) n[k] = v; };
    set('heizSchalter', s('ID_SOMMER_WINTER')); set('heizMqtt', s('MQTT_INSTANZ')); set('heizTopic', s('MQTT_TOPIC'));
    set('heizBetriebsart', s('DP_BETRIEBSART')); set('heizSplitter', s('DP_SPLITTER')); set('heizBaSommer', z('BA_SOMMER')); set('heizBaWinter', z('BA_WINTER'));
    const t = s('TADO'); if (t) n.heizTado = t.replace(/\.$/, '');
    const r = /const\s+RAEUME\s*=\s*\[([^\]]*)\]/.exec(src); if (r) n.heizRaeume = r[1].split(',').map(x => x.trim()).filter(Boolean).join(', ');
    return n;
}
module.exports = { SommerWinter, heizungAusScript };
