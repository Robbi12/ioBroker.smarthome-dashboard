'use strict';
/**
 * Fenster & Heizung (ersetzt die 6 Scripts „Heizungssteuerung <Raum>“)
 *  • Fenster länger als X Min offen (nur im Winterbetrieb) → tado-Raum AUS, Telegram
 *  • solange offen: alle 15 Min Heizung erneut AUS (falls der tado-Zeitplan dazwischenfunkt)
 *    und – wenn draußen < 15 °C und Temperaturansage an – Erinnerung per Alexa + Telegram
 *  • Fenster zu → tado zurück in den Zeitplan (Overlay löschen), Telegram
 *    NEU: nur, wenn die Heizung vorher wirklich ausgeschaltet wurde (kein „zurück im Zeitplan“ nach kurzem Öffnen)
 *  • Raum mit Kaminofen (Wohnzimmer): Heizung auch AUS, solange der Ofen heiß ist (Brennraum ≥ 75 °C, aus erst unter 65 °C);
 *    AN erst, wenn Tür/Fenster zu UND Ofen kalt; keine Erinnerungen, solange der Ofen heizt
 */
const { Basis, zahl } = require('./basis');

const offenWert = (v, art) => art === '1' ? (v === 1 || v === '1' || v === true) : (v === true || v === 'true' || v === 1);

class Fensterheizung extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Fenster & Heizung');
        this.probe = cfg.fhProbe !== false;
        const t = zahl(cfg._fhTakt, 1);
        this.c = {
            sommer: cfg.fhSommer || '0_userdata.0.Heizung.Sommer-/Winterbetrieb', aussen: cfg.fhAussen || '', ansage: cfg.fhAnsage || '0_userdata.0.Temperaturansage',
            alexa: cfg.fhAlexa || '', telegram: cfg.fhTelegram === undefined ? 'telegram.0' : cfg.fhTelegram,
            erinner: zahl(cfg.fhErinnerMin, 15) * 60000 * t, aussenMax: zahl(cfg.fhAussenMax, 15),
            brennraum: cfg.fhBrennraum || 'parser.0.Brennraumtemperatur', kaminDp: cfg.fhKaminDp || '0_userdata.0.Kaminofen.Kaminofenbetrieb_Temperatur',
            kaminAn: zahl(cfg.fhKaminAn, 75), kaminAus: zahl(cfg.fhKaminAus, 65), takt: t,
        };
        if (this.probe) this.c.kaminDp = `${adapter.namespace}.probe.Fensterheizung.Kaminofenbetrieb_Temperatur`;
        this.raeume = (Array.isArray(cfg.fhRaeume) ? cfg.fhRaeume : []).filter(r => r && r.name && r.fenster && r.tado).map(r => ({
            name: String(r.name).trim(), fenster: String(r.fenster).trim(), art: String(r.offen || 'true'), tado: String(r.tado).trim().replace(/\.$/, ''),
            verz: zahl(r.verzMin, 1) * 60000 * t, kamin: !!r.kamin, z: { aus: false, timer: null, iv: null } }));
    }

    async start() {
        if (!this.raeume.length) { this.log('keine Räume eingetragen', 'warn'); return false; }
        for (const id of [this.c.sommer, this.c.aussen, this.c.ansage, this.c.brennraum, this.c.kaminDp].filter(Boolean)) await this.abo(id);
        for (const r of this.raeume) { await this.abo(r.fenster); await this.abo(r.tado + '.setting.power');
            this.on(r.fenster, o => this.fenster(r, offenWert(o.state.val, r.art))); }
        if (this.raeume.some(r => r.kamin)) {
            this.on(this.c.brennraum, o => this.brennraum(parseFloat(String(o.state.val).replace(',', '.'))));
            this.on(this.c.kaminDp, () => this.raeume.filter(r => r.kamin).forEach(r => this.kaminPruefen(r)));
            const b = parseFloat(String(this.val(this.c.brennraum)).replace(',', '.')); if (isFinite(b)) await this.brennraum(b);
        }
        this.raeume.filter(r => r.kamin).forEach(r => this.nachher(() => this.kaminPruefen(r), 3000 * this.c.takt));
        // Beim Start: offene Fenster übernehmen (Heizung schon aus? dann als „von uns aus“ merken)
        for (const r of this.raeume) {
            const offen = offenWert(this.val(r.fenster), r.art), pw = this.val(r.tado + '.setting.power');
            if (offen) { r.z.aus = pw === 'OFF'; this.fenster(r, true, true); }
        }
        this.log(`gestartet${this.probe ? ' (Probebetrieb – schaltet nicht)' : ''}: ${this.raeume.map(r => r.name + (r.kamin ? ' (mit Kaminofen)' : '')).join(', ')}`);
        return true;
    }

    winter() { return this.val(this.c.sommer) !== true; }
    kaminHeizt() { return this.val(this.c.kaminDp) === true; }
    telegram(text) {
        if (!this.c.telegram) return;
        if (this.probe) return this.log('Probe: würde Telegram senden: ' + text);
        this.a.sendTo(this.c.telegram, 'send', { text });
    }
    sagen(text) {
        if (!this.c.alexa) return;
        if (this.probe) return this.log('Probe: würde Alexa sagen: ' + text);
        this.schalte(this.c.alexa, text);
    }
    tado(r, an) {
        if (this.probe) return this.log(`Probe: würde Heizung ${r.name} ${an ? 'zurück in den Zeitplan' : 'AUS'} schalten`);
        if (an === false) this.schalte(r.tado + '.setting.power', 'OFF');
        else this.schalte(r.tado + '.overlayClearZone', true);
    }
    stopTimer(r) { clearTimeout(r.z.timer); clearInterval(r.z.iv); r.z.timer = r.z.iv = null; }

    async brennraum(t) {
        if (!isFinite(t)) return;
        const jetzt = this.kaminHeizt();
        if (t >= this.c.kaminAn && !jetzt) await this.setze(this.c.kaminDp, true, { type: 'boolean', role: 'indicator', name: `Kaminofen heizt (Brennraum ≥ ${this.c.kaminAn} °C, aus unter ${this.c.kaminAus} °C)` });
        else if (t < this.c.kaminAus && jetzt) await this.setze(this.c.kaminDp, false, { type: 'boolean', role: 'indicator', name: `Kaminofen heizt (Brennraum ≥ ${this.c.kaminAn} °C, aus unter ${this.c.kaminAus} °C)` });
        else if (this.val(this.c.kaminDp) == null) await this.setze(this.c.kaminDp, t >= this.c.kaminAn, { type: 'boolean', role: 'indicator', name: 'Kaminofen heizt' });
        this.raeume.filter(r => r.kamin).forEach(r => this.kaminPruefen(r));   // eigene Schreibvorgänge lösen keinen Handler aus
    }

    fenster(r, offen, start = false) {
        if (offen) {
            if (r.z.timer || (r.z.iv && !start)) return;
            if (!this.winter()) return;
            r.z.timer = this.nachher(() => {
                r.z.timer = null;
                if (!offenWert(this.val(r.fenster), r.art) || !this.winter()) return;
                if (r.kamin) this.kaminPruefen(r);
                else if (!r.z.aus) { r.z.aus = true; this.log(`${r.name}: Fenster offen → Heizung AUS`); this.tado(r, false); this.telegram(`Fenster ${r.name} 🔓 und Heizung ❄️ 📴`); }
                this.erinnern(r);
            }, start ? 0 : r.verz);
            return;
        }
        this.stopTimer(r);
        if (r.kamin) return this.kaminPruefen(r);
        if (r.z.aus) {
            r.z.aus = false;
            if (!this.winter()) return;
            this.log(`${r.name}: Fenster zu → Heizung zurück in den Zeitplan`);
            this.tado(r, true); this.telegram(`Fenster ${r.name} 🔒 und Heizung zurück im Zeitplan ♨️ 🔛`);
        }
    }

    erinnern(r) {
        clearInterval(r.z.iv);
        r.z.iv = this.alle(() => {
            if (!offenWert(this.val(r.fenster), r.art)) { this.stopTimer(r); return; }
            if (!this.winter()) return;
            if (!r.kamin && !this.probe) this.schalte(r.tado + '.setting.power', 'OFF');   // tado-Zeitplan überstimmen
            if (r.kamin && this.kaminHeizt()) return;   // Ofen heizt: keine Erinnerung
            const a = parseFloat(String(this.val(this.c.aussen)).replace(',', '.'));
            if (isFinite(a) && a < this.c.aussenMax && this.val(this.c.ansage) === true) {
                this.sagen(`Fenster ${r.name} schließen`); this.telegram(`!!!!Fenster ${r.name} noch offen!!!!`);
            }
        }, this.c.erinner);
    }

    /** Raum mit Kaminofen: AUS wenn Fenster/Tür offen (nach Wartezeit) ODER Ofen heiß; AN nur wenn zu UND kalt */
    kaminPruefen(r) {
        if (!this.winter()) return;
        const offen = offenWert(this.val(r.fenster), r.art), heiss = this.kaminHeizt(), pw = this.val(r.tado + '.setting.power');
        const offenLange = offen && !r.z.timer;   // Wartezeit abgelaufen
        if (!offen && heiss) r.z.fensterWar = false;   // Fenster wieder zu, während der Ofen noch heizt → beim Abkühlen ist der Ofen der Grund, nicht das Fenster
        if (offenLange || heiss) {
            if (offenLange) r.z.fensterWar = true;   // merken, ob das Fenster beteiligt war – für die richtige Meldung beim Wiedereinschalten
            if (heiss) r.z.kaminWar = true;
            if (pw !== 'OFF' || !r.z.aus) {
                r.z.aus = true; this.log(`${r.name}: Heizung AUS (${heiss ? 'Kaminofen heizt' : 'Fenster/Tür offen'})`);
                if (!this.probe) this.schalte(r.tado + '.setting.power', 'OFF'); else this.log(`Probe: würde Heizung ${r.name} AUS schalten`);
                if (!heiss) this.telegram(`Fenster ${r.name} 🔓 und Heizung ❄️ 📴`);
            }
            if (heiss && r.z.iv) { clearInterval(r.z.iv); r.z.iv = null; }
        } else if (!offen && !heiss && (pw !== 'ON' || r.z.aus)) {
            r.z.aus = false; this.log(`${r.name}: Fenster zu und Ofen kalt → Heizung AN`);
            if (this.probe) return this.log(`Probe: würde Heizung ${r.name} AN schalten`);
            this.schalte(r.tado + '.setting.power', 'ON');
            this.nachher(() => this.schalte(r.tado + '.overlayClearZone', true), 10000 * this.c.takt);
            // Meldung nach Grund: nur Ofen abgekühlt → keine Fenster-Meldung
            if (r.z.fensterWar || !r.z.kaminWar) this.telegram(`Fenster ${r.name} 🔒 und Heizung ♨️ 🔛`);
            else this.telegram(`🔥 Kaminofen abgekühlt – Heizung ${r.name} wieder an ♨️ 🔛`);
            r.z.fensterWar = false; r.z.kaminWar = false;
        }
    }
}

/** Räume aus den Scripts „Heizungssteuerung …“ lesen (Liste von Script-Quelltexten) */
function fensterheizungAusScripten(quellen) {
    const raeume = [], n = {};
    for (const src of quellen) {
        const k = {}; let m; const re = /const\s+(\w+)\s*=\s*['"]([^'"]+)['"]/g; while ((m = re.exec(src))) k[m[1]] = m[2];
        const name = (/Fenster ([^'"!]+?) 🔓/.exec(src) || [])[1];
        const tado = (/['"](tado\.\d+\.\d+\.Rooms\.\d+)\.setting\.power['"]/.exec(src) || [])[1] || (k.ID_TADO_POWER || '').replace(/\.setting\.power$/, '');
        let fenster = (/on\(\s*\{\s*id:\s*['"]([^'"]+)['"]/.exec(src) || [])[1] || k.ID_TUER_DUNSTABZUG;
        if (!name || !tado || !fenster) continue;
        const kamin = /BRENNRAUM|Kaminofen/i.test(src);
        const zeiten = [...src.matchAll(/\},\s*(\d+)\s*\*\s*60\s*\*\s*1000\s*\)/g)].map(x => Number(x[1]));   // erst Erinnerung (15), zuletzt die Wartezeit
        const verz = zeiten.length ? zeiten[zeiten.length - 1] : (kamin ? 2 : 1);
        raeume.push({ name: name.trim(), fenster, offen: /=== 1\)/.test(src) ? '1' : 'true', tado, verzMin: verz, kamin });
        if (!n.fhAussen) { const a = (/getState\(['"]([^'"]*aussen[^'"]*)['"]\)/i.exec(src) || [])[1] || k.ID_AUSSENTEMPERATUR; if (a) n.fhAussen = a; }
        if (!n.fhAlexa) { const a = (/['"](alexa2\.[^'"]+\.Commands\.speak)['"]/.exec(src) || [])[1]; if (a) n.fhAlexa = a; }
        if (kamin) { if (k.ID_BRENNRAUM_TEMP) n.fhBrennraum = k.ID_BRENNRAUM_TEMP; if (k.ID_KAMIN_TEMPERATUR) n.fhKaminDp = k.ID_KAMIN_TEMPERATUR; }
    }
    n.fhRaeume = raeume;
    return n;
}

module.exports = { Fensterheizung, fensterheizungAusScripten };
