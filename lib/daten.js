'use strict';
/*
 * Datenlieferanten fürs Dashboard – Schritt 6a
 *  SolarPrognose  (vorher Solar_Prognose)       Forecast.Solar je Dachfläche → <Solar>.Prognose, Heute/Morgen/Rest_heute_kWh
 *  EnergieBilanz  (vorher Energie_Tagesbilanz)  Tagesenergie aus den E3DC-Leistungen → <Energie>.Heute.* / Gestern.*
 *  Abregelung     (vorher Abregelung_Waechter)  Einspeisung an der 70-%-Grenze, verlorene kWh (mit der Prognose)
 *  Pollen         (vorher DWD_Pollenflug)       DWD-Pollenflug-Gefahrenindex für eine Teilregion
 *  Kaminofen      (vorher Kaminofen_Verlauf)    Brennraumtemperatur der letzten 24 h, Tageshöchstwert, Anheizen
 * Probebetrieb (gemeinsam für alle fünf): geschrieben wird nach smarthome-dashboard.<inst>.probe.<Bereich>.
 * Zähler (Energie, Abregelung) übernehmen beim ersten Probestart den Stand der Scripts und zählen dann parallel mit.
 */
const https = require('https');
const { Basis, zahl } = require('./basis');

function holeJson(url, timeout = 20000) {
    return new Promise((resolve, reject) => {
        const mod = url.startsWith('http:') ? require('http') : https;
        const req = mod.get(url, { timeout, headers: { Accept: 'application/json', 'User-Agent': 'ioBroker smarthome-dashboard' } }, res => {
            let d = ''; res.setEncoding('utf8');
            res.on('data', c => d += c);
            res.on('end', () => {
                let j = null; try { j = JSON.parse(d); } catch (e) { /* unten */ }
                if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}${j && j.message && j.message.text ? ' – ' + j.message.text : ''}`));
                j ? resolve(j) : reject(new Error('Antwort nicht lesbar'));
            });
        });
        req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
        req.on('error', reject);
    });
}
const tagStr = (off = 0) => new Date(Date.now() + off * 864e5).toLocaleDateString('sv-SE');

/** gemeinsame Grundlage: Ziel-Ordner je nach Probebetrieb, Zähler beim ersten Probestart vom Script übernehmen */
class Daten extends Basis {
    constructor(adapter, cfg, name, bereich, liveStandard, liveKey) {
        super(adapter, name);
        this.probe = cfg.datenProbe !== false;
        this.live = (cfg[liveKey] || liveStandard).replace(/\.$/, '');
        this.P = this.probe ? `${adapter.namespace}.probe.${bereich}` : this.live;
        this.cfg = cfg;
    }
    num(id) { const v = parseFloat(this.val(id)); return isNaN(v) ? null : v; }
    /** im Probebetrieb: fehlt der eigene Wert noch, den des Scripts übernehmen */
    async startwert(rel, def, common) {
        const id = `${this.P}.${rel}`;
        if (this.val(id) != null) { if (!this.da.has(id)) await this.setze(id, this.val(id), common); return; }
        const live = this.probe ? this.val(`${this.live}.${rel}`) : null;
        await this.setze(id, live != null ? live : def, common);
    }
    async vorbereiten() { await this.abo(this.P + '.*'); if (this.probe) await this.abo(this.live + '.*'); }
    startLog(t) { this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schreibt nach ' + this.P + ')' : ''} · ${t}`); }
}

// ---------------------------------------------------------------------------------------------
class SolarPrognose extends Daten {
    constructor(adapter, cfg) {
        super(adapter, cfg, 'Solar-Prognose', 'Solar', '0_userdata.0.Solar', 'solarPrefix');
        this.flaechen = (cfg.solarFlaechen || []).filter(f => f && Number(f.kwp) > 0);
        this.api = cfg._solarApi || 'https://api.forecast.solar';
        this.von = zahl(cfg.solarVon, 5); this.bis = zahl(cfg.solarBis, 21);
    }
    async abrufen() {
        if (!this.pos) throw new Error('Kein Standort in den ioBroker-Systemeinstellungen eingetragen');
        const watts = {}, wh = {};
        for (const f of this.flaechen) {
            const j = await holeJson(`${this.api}/estimate/${this.pos.lat.toFixed(4)}/${this.pos.lon.toFixed(4)}/${zahl(f.neigung, 30)}/${zahl(f.ausrichtung, 0)}/${Number(f.kwp)}`);
            const r = j.result || {};
            for (const [k, v] of Object.entries(r.watts || {})) watts[k] = (watts[k] || 0) + v;
            for (const [k, v] of Object.entries(r.watt_hours_period || {})) wh[k] = (wh[k] || 0) + v;
        }
        const summe = d => Object.entries(wh).filter(([k]) => k.startsWith(tagStr(d))).reduce((s, [, v]) => s + v, 0) / 1000;
        const rest = Object.entries(wh).filter(([k]) => k.startsWith(tagStr(0)) && new Date(k.replace(' ', 'T')).getTime() > Date.now()).reduce((s, [, v]) => s + v, 0) / 1000;
        const r1 = x => Math.round(x * 10) / 10, heute = r1(summe(0)), morgen = r1(summe(1));
        const e = { type: 'number', role: 'value.energy', unit: 'kWh' };
        await this.setze(this.P + '.Prognose', JSON.stringify({ watts, wh, heute, morgen, stand: new Date().toISOString() }), { type: 'string', role: 'json', name: 'Prognose' });
        await this.setze(this.P + '.Heute_kWh', heute, Object.assign({ name: 'Heute_kWh' }, e));
        await this.setze(this.P + '.Morgen_kWh', morgen, Object.assign({ name: 'Morgen_kWh' }, e));
        await this.setze(this.P + '.Rest_heute_kWh', r1(rest), Object.assign({ name: 'Rest_heute_kWh' }, e));
        this.log(`heute ${heute} kWh (noch ${r1(rest)}), morgen ${morgen} kWh`);
    }
    async start() {
        if (!this.flaechen.length) { this.log('keine Dachflächen eingetragen', 'error'); return false; }
        const sys = await this.a.getForeignObjectAsync('system.config').catch(() => null);
        const lat = sys && sys.common && parseFloat(sys.common.latitude), lon = sys && sys.common && parseFloat(sys.common.longitude);
        this.pos = isNaN(lat) || isNaN(lon) ? null : { lat, lon };
        await this.vorbereiten();
        const lauf = () => this.abrufen().catch(e => this.log(e.message + (/429/.test(e.message) ? ' – nächster Versuch zur vollen Stunde' : ''), 'warn'));
        // Forecast.Solar erlaubt nur wenige Abrufe pro Stunde: beim Start nur abrufen, wenn die gespeicherte Prognose älter als 1 Std ist
        let stand = 0; try { stand = Date.parse(JSON.parse(this.val(this.P + '.Prognose') || '{}').stand) || 0; } catch (e) { stand = 0; }
        if (Date.now() - stand > 3600e3) this.nachher(lauf, 2000);
        else this.log(`Prognose von ${new Date(stand).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} ist noch aktuell – nächster Abruf zur vollen Stunde`);
        this.minutenTakt((h, m) => { if (m === 7 && h >= this.von && h <= this.bis) lauf(); });
        this.startLog(this.flaechen.map(f => `${f.name || 'Fläche'} ${f.kwp} kWp`).join(', '));
        return true;
    }
}

// ---------------------------------------------------------------------------------------------
const FELDER = { PV: 'PV-Erzeugung', Hausverbrauch: 'Hausverbrauch', Netzbezug: 'Netzbezug', Einspeisung: 'Einspeisung', AkkuGeladen: 'Akku geladen', AkkuEntladen: 'Akku entladen', Wallbox: 'Wallbox' };
class EnergieBilanz extends Daten {
    constructor(adapter, cfg) {
        super(adapter, cfg, 'Energie-Tagesbilanz', 'Energie', '0_userdata.0.Energie', 'energiePrefix');
        const E = (cfg.e3dcEms || 'e3dc-rscp.0.EMS').replace(/\.$/, '');
        this.dp = { pv: E + '.POWER_PV', home: E + '.POWER_HOME', grid: E + '.POWER_GRID', bat: E + '.POWER_BAT', wb: cfg.energieWallbox || '' };
        this.ohneWb = cfg.energieOhneWallbox !== false;
        this.taktS = zahl(cfg._energieTakt, 10);
        this.summe = {}; this.letzter = Date.now();
        this.verlauf = []; this.eimer = null;   // Tagesverlauf: je 5 Minuten [Minute des Tages, PV W, Haus W]
    }
    heute() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    w(id) { const v = parseFloat(this.val(id)); return isNaN(v) ? 0 : v; }
    async tagesWechsel() {
        await this.setze(`${this.P}.Gestern.Verlauf`, JSON.stringify(this.verlauf), { type: 'string', role: 'json', name: 'Verlauf gestern (je 5 Min: Minute, PV W, Haus W)' });
        this.verlauf = []; this.eimer = null; await this.setze(`${this.P}.Heute.Verlauf`, '[]');
        for (const k of Object.keys(FELDER)) { await this.setze(`${this.P}.Gestern.${k}`, Math.round(this.summe[k] * 100) / 100); this.summe[k] = 0; await this.setze(`${this.P}.Heute.${k}`, 0); }
        await this.setze(`${this.P}.Datum`, this.heute());
        this.log('neuer Tag – Werte nach „Gestern“ übertragen');
    }
    async takt() {
        const jetzt = Date.now(), h = Math.min(jetzt - this.letzter, 5 * 60000) / 3600000;
        this.letzter = jetzt;
        if (this.val(`${this.P}.Datum`) !== this.heute()) await this.tagesWechsel();
        const pv = Math.max(0, this.w(this.dp.pv)), grid = this.w(this.dp.grid), bat = this.w(this.dp.bat), wb = this.dp.wb ? Math.max(0, this.w(this.dp.wb)) : 0;
        let home = Math.max(0, this.w(this.dp.home)); if (this.ohneWb) home = Math.max(0, home - wb);
        const plus = (k, watt) => { this.summe[k] += watt * h / 1000; };
        plus('PV', pv); plus('Hausverbrauch', home); plus('Netzbezug', Math.max(0, grid)); plus('Einspeisung', Math.max(0, -grid));
        plus('AkkuGeladen', Math.max(0, bat)); plus('AkkuEntladen', Math.max(0, -bat)); plus('Wallbox', wb);
        for (const k of Object.keys(FELDER)) await this.setze(`${this.P}.Heute.${k}`, Math.round(this.summe[k] * 100) / 100);
        // Tagesverlauf in 5-Minuten-Schritten (für die Kurve „Heute“ im Dashboard)
        const d = new Date(jetzt), min = Math.floor((d.getHours() * 60 + d.getMinutes()) / 5) * 5;
        if (this.eimer && this.eimer.min !== min) {
            const e = this.eimer; this.verlauf = this.verlauf.filter(x => x[0] !== e.min);
            this.verlauf.push([e.min, Math.round(e.pv / e.n), Math.round(e.home / e.n)]);
            await this.setze(`${this.P}.Heute.Verlauf`, JSON.stringify(this.verlauf), { type: 'string', role: 'json', name: 'Verlauf heute (je 5 Min: Minute, PV W, Haus W)' });
            this.eimer = null;
        }
        if (!this.eimer) this.eimer = { min, pv: 0, home: 0, n: 0 };
        this.eimer.pv += pv; this.eimer.home += home; this.eimer.n++;
    }
    async start() {
        await this.vorbereiten();
        for (const id of Object.values(this.dp)) if (id) await this.abo(id);
        for (const tag of ['Heute', 'Gestern']) for (const [k, name] of Object.entries(FELDER))
            await this.startwert(`${tag}.${k}`, 0, { type: 'number', role: 'value.energy', unit: 'kWh', name: `${name} ${tag.toLowerCase()}` });
        await this.startwert('Datum', this.heute(), { type: 'string', role: 'text', name: 'Datum der Tageswerte' });
        for (const k of Object.keys(FELDER)) this.summe[k] = this.num(`${this.P}.Heute.${k}`) || 0;
        await this.startwert('Heute.Verlauf', '[]', { type: 'string', role: 'json', name: 'Verlauf heute (je 5 Min: Minute, PV W, Haus W)' });
        await this.startwert('Gestern.Verlauf', '[]', { type: 'string', role: 'json', name: 'Verlauf gestern (je 5 Min: Minute, PV W, Haus W)' });
        if (this.val(`${this.P}.Datum`) === this.heute()) { try { this.verlauf = JSON.parse(this.val(`${this.P}.Heute.Verlauf`) || '[]') || []; } catch (e) { this.verlauf = []; } }
        this.letzter = Date.now();
        this.alle(() => this.takt().catch(e => this.log(e.message, 'warn')), this.taktS * 1000);
        this.startLog(`heute bisher PV ${this.summe.PV.toFixed(2)} kWh, Haus ${this.summe.Hausverbrauch.toFixed(2)} kWh`);
        return true;
    }
}

// ---------------------------------------------------------------------------------------------
class Abregelung extends Daten {
    constructor(adapter, cfg, solar) {
        super(adapter, cfg, 'Abregelung', 'Abregelung', '0_userdata.0.Abregelung', 'abregPrefix');
        const E = (cfg.e3dcEms || 'e3dc-rscp.0.EMS').replace(/\.$/, '');
        // Prognose: vom Solar-Modul des Adapters, sonst vom Script
        const sp = solar ? solar.P : (cfg.solarPrefix || '0_userdata.0.Solar').replace(/\.$/, '');
        this.dp = { pv: E + '.POWER_PV', grid: E + '.POWER_GRID', bat: E + '.POWER_BAT', soc: E + '.BAT_SOC', grenze: E + '.DERATE_AT_POWER_VALUE', prognose: sp + '.Prognose' };
        this.toleranz = zahl(cfg.abregToleranz, 96) / 100; this.akku = zahl(cfg.abregAkkuW, 300); this.taktS = zahl(cfg._abregTakt, 10);
        this.aktivSeit = null;
    }
    async add(rel, x) {   // ungerundet mitzählen (das Script rundete jeden 10-s-Schritt auf 1 Wh – kleine Verluste gingen dabei unter)
        const id = `${this.P}.${rel}`; this.acc = this.acc || {};
        const alt = this.num(id) || 0;
        if (this.acc[rel] == null || Math.abs(this.acc[rel] - alt) > 0.001) this.acc[rel] = alt;   // von außen geändert (Tageswechsel …)
        this.acc[rel] += x;
        await this.setze(id, Math.round(this.acc[rel] * 1000) / 1000);
    }
    prognoseJetzt() {
        let j = null; try { j = JSON.parse(this.val(this.dp.prognose) || 'null'); } catch (e) { /* keine */ }
        if (!j || !j.watts) return null;
        const pts = Object.entries(j.watts).map(([k, v]) => [new Date(k.replace(' ', 'T')).getTime(), v]).sort((a, b) => a[0] - b[0]), t = Date.now();
        for (let i = 1; i < pts.length; i++) if (pts[i][0] >= t && pts[i - 1][0] <= t) { const f = (t - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f; }
        return null;
    }
    async pruefen() {
        const pv = this.num(this.dp.pv), grid = this.num(this.dp.grid), bat = this.num(this.dp.bat), grenze = this.num(this.dp.grenze) || 9919;
        if (pv == null || grid == null) return;
        const ein = -grid, anGrenze = ein >= grenze * this.toleranz && (bat == null || bat < this.akku);
        if (anGrenze !== (this.val(`${this.P}.Aktiv`) === true)) {
            await this.setze(`${this.P}.Aktiv`, anGrenze);
            if (anGrenze) { this.aktivSeit = Date.now(); this.log(`Einspeisung an der Grenze (${Math.round(ein)} W von ${grenze} W), Akku ${this.num(this.dp.soc)} % – Sonnenstrom wird abgeregelt`); }
            else if (this.aktivSeit) { this.log(`vorbei nach ${Math.round((Date.now() - this.aktivSeit) / 60000)} Min, heute bisher ${this.num(this.P + '.Heute_kWh')} kWh verloren`); this.aktivSeit = null; }
        }
        if (!anGrenze) return;
        await this.add('Heute_Minuten', this.taktS / 60);
        const erw = this.prognoseJetzt(); if (erw == null) return;
        const verlust = Math.max(0, erw - pv) / 1000 * (this.taktS / 3600);
        if (verlust > 0) for (const k of ['Heute_kWh', 'Monat_kWh', 'Jahr_kWh', 'Gesamt_kWh']) await this.add(k, verlust);
    }
    async tagesWechsel() {
        const P = this.P, heute = this.num(P + '.Heute_kWh') || 0, min = this.num(P + '.Heute_Minuten') || 0;
        let v = []; try { v = JSON.parse(this.val(P + '.Verlauf') || '[]'); } catch (e) { v = []; }
        const gestern = new Date(Date.now() - 3600000).toLocaleDateString('sv-SE');
        v.push({ tag: gestern, kWh: Math.round(heute * 100) / 100, min: Math.round(min) });
        await this.setze(P + '.Verlauf', JSON.stringify(v.slice(-60)));
        await this.setze(P + '.Gestern_kWh', Math.round(heute * 100) / 100); await this.setze(P + '.Heute_kWh', 0); await this.setze(P + '.Heute_Minuten', 0);
        const d = new Date();
        if (d.getDate() === 1) await this.setze(P + '.Monat_kWh', 0);
        if (d.getDate() === 1 && d.getMonth() === 0) await this.setze(P + '.Jahr_kWh', 0);
        if (heute > 0) this.log(`Tagesbilanz ${gestern}: ${heute.toFixed(2)} kWh verloren (${Math.round(min)} Min an der Grenze)`);
    }
    async start() {
        await this.vorbereiten();
        for (const id of Object.values(this.dp)) await this.abo(id);
        await this.startwert('Aktiv', false, { type: 'boolean', role: 'indicator', name: 'Aktiv' });
        for (const k of ['Heute_kWh', 'Gestern_kWh', 'Monat_kWh', 'Jahr_kWh', 'Gesamt_kWh']) await this.startwert(k, 0, { type: 'number', role: 'value', unit: 'kWh', name: k });
        await this.startwert('Heute_Minuten', 0, { type: 'number', role: 'value', unit: 'min', name: 'Heute_Minuten' });
        await this.startwert('Verlauf', '[]', { type: 'string', role: 'json', name: 'Verlauf' });
        this.alle(() => this.pruefen().catch(e => this.log(e.message, 'warn')), this.taktS * 1000);
        this.minutenTakt((h, m) => { if (h === 0 && m === 0) this.tagesWechsel(); });
        this.startLog(`Grenze ${this.num(this.dp.grenze) || 9919} W, Prognose ${this.prognoseJetzt() == null ? 'noch nicht da' : 'vorhanden'} (${this.dp.prognose})`);
        return true;
    }
}

// ---------------------------------------------------------------------------------------------
const ARTEN = ['Hasel', 'Erle', 'Esche', 'Birke', 'Graeser', 'Roggen', 'Beifuss', 'Ambrosia'];
class Pollen extends Daten {
    constructor(adapter, cfg) {
        super(adapter, cfg, 'Pollenflug', 'Pollen', '0_userdata.0.Pollen', 'pollenPrefix');
        this.region = zahl(cfg.pollenRegion, 122);
        this.url = cfg._pollenUrl || 'https://opendata.dwd.de/climate_environment/health/alerts/s31fg.json';
        this.geloggt = false;
    }
    async aktualisieren() {
        const d = await holeJson(this.url, 15000), liste = d.content || [];
        const r = liste.find(x => x.partregion_id === this.region) || liste.find(x => x.region_id === this.region);
        if (!r) {   // nur dann die Liste aller Teilregionen ins Log
            if (!this.geloggt) { this.geloggt = true; this.log('Teilregionen: ' + liste.map(x => `${x.partregion_id !== -1 ? x.partregion_id : x.region_id} ${x.partregion_name || x.region_name}`).join(' · ')); }
            throw new Error(`Teilregion ${this.region} nicht gefunden – im Admin anpassen (Liste im Log)`);
        }
        const m = /(\d{4})-(\d{2})-(\d{2})/.exec(d.last_update || ''), verschoben = m && `${m[1]}-${m[2]}-${m[3]}` < tagStr(0);
        const pollen = {};
        for (const art of ARTEN) {
            const p = (r.Pollen || {})[art] || {}, s = x => String(x == null ? '0' : x);
            pollen[art] = verschoben ? { heute: s(p.tomorrow), morgen: s(p.dayafter_to), uebermorgen: '0' } : { heute: s(p.today), morgen: s(p.tomorrow), uebermorgen: s(p.dayafter_to) };
            for (const k of ['heute', 'morgen', 'uebermorgen']) await this.setze(`${this.P}.${art}.${k}`, pollen[art][k], { type: 'string', role: 'text', name: `${art} ${k}` });
        }
        const region = r.partregion_name || r.region_name;
        await this.setze(`${this.P}.json`, JSON.stringify({ region, stand: d.last_update || '', naechste: d.next_update || '', pollen }), { type: 'string', role: 'text', name: 'json' });
        const aktiv = ARTEN.filter(a => pollen[a].heute !== '0').map(a => `${a} ${pollen[a].heute}`);
        this.log(`${region}: ${aktiv.length ? aktiv.join(', ') : 'heute kein Pollenflug'} (Stand ${d.last_update || '?'})`);
    }
    async start() {
        await this.vorbereiten();
        const lauf = () => this.aktualisieren().catch(e => this.log(e.message, 'warn'));
        this.nachher(lauf, 2500);
        this.minutenTakt((h, m) => { if ((m === 15 && [11, 13, 17].includes(h)) || (h === 0 && m === 5)) lauf(); });
        this.startLog(`Teilregion ${this.region}`);
        return true;
    }
}

// ---------------------------------------------------------------------------------------------
class Kaminofen extends Daten {
    constructor(adapter, cfg) {
        super(adapter, cfg, 'Kaminofen-Verlauf', 'Kaminofen', '0_userdata.0.Kaminofen', 'kaminPrefix');
        this.quelle = cfg.kaminQuelle || 'parser.0.Brennraumtemperatur'; this.zugQuelle = cfg.kaminZug || 'parser.0.Kaminzug';
        this.taktMin = zahl(cfg.kaminTaktMin, 2); this.stunden = zahl(cfg.kaminStunden, 24); this.anheiz = zahl(cfg.kaminAnheizGrad, 80);
        this.aussenQuelle = cfg.kaminAussen || cfg.fhAussen || ''; this.ledQuelle = cfg.kaminLed || 'parser.0.LED Status'; this.tuerQuelle = cfg.kaminTuer || 'parser.0.Ofentür';
        this.vorher = null; this.ledVorher = null; this.tuerVorher = null;
    }
    /** LED-Farbe des fire+ → Phase (Grün blinkt = Anheizen, Grün = Regelbetrieb, Gelb = nachlegen, Gelb blinkt = letzte Möglichkeit …) */
    static phase(led) {
        const l = String(led ?? '').trim(); if (!l) return '';
        if (/gr(ü|ue|u)n/i.test(l)) return /blink/i.test(l) ? 'Anheizen' : 'Regelbetrieb';
        if (/gelb/i.test(l)) return /blink/i.test(l) ? 'Letzte Möglichkeit' : 'Nachlegen';
        if (/violett/i.test(l)) return 'Gluterhaltung'; if (/orange/i.test(l)) return 'Glutabbrand'; if (/^aus/i.test(l)) return 'aus';
        return '';
    }
    async ereignis(text) {
        let l = []; try { l = JSON.parse(this.val(`${this.P}.Ereignisse`) || '[]'); } catch (e) { l = []; }
        const jetzt = Math.round(Date.now() / 1000); l.push([jetzt, text]); l = l.filter(e => e[0] >= jetzt - this.stunden * 3600);
        await this.setze(`${this.P}.Ereignisse`, JSON.stringify(l));
        if (/Nachlegen|Letzte/.test(text)) { const b = this.brand(); if (b) { b.nach = (b.nach || 0) + (text === 'Nachlegen' ? 1 : 0); await this.setze(`${this.P}.Brand_Aktuell`, JSON.stringify(b)); } }
    }
    brand() { try { const b = JSON.parse(this.val(`${this.P}.Brand_Aktuell`) || 'null'); return b && b.s ? b : null; } catch (e) { return null; } }
    async ledGeaendert() {
        const ph = Kaminofen.phase(this.val(this.ledQuelle));
        if (!ph || ph === this.ledVorher) return;
        const alt = this.ledVorher; this.ledVorher = ph; if (alt === null) return;   // erster Wert nach dem Start: nur merken
        await this.ereignis(ph);
    }
    async tuerGeaendert() {
        const v = String(this.val(this.tuerQuelle) ?? '').trim(); if (!v) return;
        const auf = !/^zu$/i.test(v); if (auf === this.tuerVorher) return;
        const alt = this.tuerVorher; this.tuerVorher = auf; if (alt === null) return;
        await this.ereignis(auf ? 'Tür auf' : 'Tür zu');
    }
    /** ein Brand: von „über Anheizgrad“ bis „wieder darunter“ → Liste Braende [{s, e, max, nach}] (Zeiten in s) */
    async brandPruefen(t, jetzt, zug = null) {
        const b = this.brand(), sek = Math.round(jetzt / 1000);
        const au = this.aussenQuelle ? parseFloat(String(this.val(this.aussenQuelle) ?? '').replace(',', '.')) : NaN;
        if (t >= this.anheiz) {
            const n = b || { s: sek, max: Math.round(t), nach: 0 };
            if (t > n.max) n.max = Math.round(t);
            // Zug (Unterdruck, negativ) und Außentemperatur während des Brandes mitschreiben
            if (zug != null) { const za = Math.abs(zug); n.zmax = Math.max(n.zmax || 0, Math.round(za * 10) / 10); n.zs = (n.zs || 0) + za; n.zn = (n.zn || 0) + 1; }
            if (isFinite(au)) { n.as = (n.as || 0) + au; n.an = (n.an || 0) + 1; }
            await this.setze(`${this.P}.Brand_Aktuell`, JSON.stringify(n));
        } else if (b && t < this.anheiz - 10) {
            let l = []; try { l = JSON.parse(this.val(`${this.P}.Braende`) || '[]'); } catch (e) { l = []; }
            const r1 = x => Math.round(x * 10) / 10;
            if (sek - b.s >= 15 * 60) { const e = { s: b.s, e: sek, max: b.max, nach: b.nach || 0 };
                if (b.zn) { e.zmax = b.zmax; e.zmit = r1(b.zs / b.zn); }
                if (b.an) e.aussen = r1(b.as / b.an);
                l.push(e); l = l.slice(-500); await this.setze(`${this.P}.Braende`, JSON.stringify(l)); }
            await this.setze(`${this.P}.Brand_Aktuell`, '');
        }
    }
    async messen() {
        const t = parseFloat(String(this.val(this.quelle)).replace(',', '.')); if (!isFinite(t)) return;
        let liste = []; try { liste = JSON.parse(this.val(`${this.P}.Verlauf_Brennraum`) || '[]'); } catch (e) { liste = []; }
        const jetzt = Date.now();
        const z = parseFloat(String(this.val(this.zugQuelle)).replace(',', '.'));
        liste.push(isFinite(z) ? [Math.round(jetzt / 1000), Math.round(t), Math.round(z * 10) / 10] : [Math.round(jetzt / 1000), Math.round(t)]);   // [Zeit, °C, Kaminzug Pa]
        liste = liste.filter(p => p[0] >= jetzt / 1000 - this.stunden * 3600);
        await this.setze(`${this.P}.Verlauf_Brennraum`, JSON.stringify(liste));
        if (t > (this.num(`${this.P}.Max_Heute`) || 0)) await this.setze(`${this.P}.Max_Heute`, Math.round(t));
        if (this.vorher !== null && this.vorher < this.anheiz && t >= this.anheiz) await this.setze(`${this.P}.Angeheizt_Um`, jetzt);
        this.vorher = t;
        await this.brandPruefen(t, jetzt, isFinite(z) ? z : null);
    }
    async start() {
        await this.vorbereiten(); await this.abo(this.quelle); await this.abo(this.zugQuelle); if (this.aussenQuelle) await this.abo(this.aussenQuelle);
        await this.abo(this.ledQuelle); await this.abo(this.tuerQuelle);
        this.on(this.ledQuelle, () => this.ledGeaendert().catch(e => this.log(e.message, 'warn')));
        this.on(this.tuerQuelle, () => this.tuerGeaendert().catch(e => this.log(e.message, 'warn')));
        await this.startwert('Verlauf_Brennraum', '[]', { type: 'string', role: 'json', name: 'Brennraumtemperatur Verlauf [[Zeit, °C, Kaminzug Pa], …]' });
        await this.startwert('Max_Heute', 0, { type: 'number', role: 'value.temperature', unit: '°C', name: 'Höchste Brennraumtemperatur heute' });
        await this.startwert('Angeheizt_Um', 0, { type: 'number', role: 'value.time', name: 'Zuletzt angeheizt' });
        await this.startwert('Ereignisse', '[]', { type: 'string', role: 'json', name: 'Ofen-Ereignisse [[Zeit s, Text], …] (Phasen aus der LED, Tür auf/zu)' });
        await this.startwert('Braende', '[]', { type: 'string', role: 'json', name: 'Brände [{s: Start, e: Ende (s), max: °C, nach: Nachlegen, zmax/zmit: Kaminzug Pa, aussen: °C}]' });
        await this.startwert('Brand_Aktuell', '', { type: 'string', role: 'json', name: 'laufender Brand {s, max, nach}' });
        await this.startwert('Asche_Geleert', 0, { type: 'number', role: 'value.time', name: 'Asche zuletzt geleert (vom Dashboard gesetzt)', write: true });
        this.ledVorher = Kaminofen.phase(this.val(this.ledQuelle)) || null; { const v = String(this.val(this.tuerQuelle) ?? '').trim(); this.tuerVorher = v ? !/^zu$/i.test(v) : null; }
        this.nachher(() => this.messen(), 3000);
        this.minutenTakt((h, m) => { if (m % this.taktMin === 0) this.messen(); if (h === 0 && m === 0) this.setze(`${this.P}.Max_Heute`, 0); });
        this.startLog(`Quelle ${this.quelle}, alle ${this.taktMin} Min, ${this.stunden} h`);
        return true;
    }
}

/** Einstellungen aus den fünf Scripts lesen (Quelltexte: { solar, energie, abreg, pollen, kamin }) */
function datenAusScripten(q) {
    const s = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src || ''); return m ? m[1] : undefined; };
    const z = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*([\\d.]+)`).exec(src || ''); return m ? Number(m[1]) : undefined; };
    const n = {}, set = (k, v) => { if (v !== undefined) n[k] = v; };
    if (q.solar) {
        const f = /const\s+FLAECHEN\s*=\s*\[([\s\S]*?)\];/.exec(q.solar);
        if (f) n.solarFlaechen = [...f[1].matchAll(/name:\s*'([^']*)'\s*,\s*neigung:\s*(-?[\d.]+)\s*,\s*ausrichtung:\s*(-?[\d.]+)\s*,\s*kwp:\s*([\d.]+)/g)].map(m => ({ name: m[1], neigung: +m[2], ausrichtung: +m[3], kwp: +m[4] }));
        set('solarPrefix', s(q.solar, 'BASIS'));
    }
    if (q.energie) {
        set('energiePrefix', s(q.energie, 'BASIS'));
        const pv = /pv:\s*'([^']+)\.POWER_PV'/.exec(q.energie); if (pv) n.e3dcEms = pv[1];
        const wb = /wb:\s*'([^']+)'/.exec(q.energie); if (wb) n.energieWallbox = wb[1];
        const o = /HAUS_OHNE_WALLBOX\s*=\s*(true|false)/.exec(q.energie); if (o) n.energieOhneWallbox = o[1] === 'true';
    }
    if (q.abreg) {
        set('abregPrefix', s(q.abreg, 'BASIS'));
        const t = z(q.abreg, 'TOLERANZ'); if (t !== undefined) n.abregToleranz = Math.round(t * 100);
        set('abregAkkuW', z(q.abreg, 'AKKU_NIMMT_W'));
    }
    if (q.pollen) { set('pollenRegion', z(q.pollen, 'TEILREGION')); set('pollenPrefix', s(q.pollen, 'BASIS')); }
    if (q.kamin) { set('kaminQuelle', s(q.kamin, 'QUELLE')); set('kaminPrefix', s(q.kamin, 'P')); set('kaminTaktMin', z(q.kamin, 'TAKT_MIN')); set('kaminStunden', z(q.kamin, 'STUNDEN')); set('kaminAnheizGrad', z(q.kamin, 'ANHEIZ_GRAD')); }
    return n;
}
module.exports = { SolarPrognose, EnergieBilanz, Abregelung, Pollen, Kaminofen, datenAusScripten };
