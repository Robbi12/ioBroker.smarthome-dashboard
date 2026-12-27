// Testet lib/daten.js: Solar-Prognose, Energie-Tagesbilanz, Abregelung, Pollenflug, Kaminofen-Verlauf.
// Aufruf: node test/daten-test.js [Ordner mit den bisherigen Scripts]
const http = require('http'), fs = require('fs'), path = require('path');
const { Basis } = require('../lib/basis');
const { SolarPrognose, EnergieBilanz, Abregelung, Pollen, Kaminofen, datenAusScripten } = require('../lib/daten');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const takte = [];
Basis.prototype.minutenTakt = function (fn) { takte.push({ m: this, fn }); };
const tick = (m, h, mi) => { const d = new Date(); d.setHours(h, mi, 0, 0); takte.filter(t => t.m === m).forEach(t => t.fn(h, mi, d.getDay(), d)); };

const tag = (off, h) => { const d = new Date(Date.now() + off * 864e5); return d.toLocaleDateString('sv-SE') + ' ' + String(h).padStart(2, '0') + ':00:00'; };
const t1 = new Date(Date.now() - 1800e3), t2 = new Date(Date.now() + 1800e3), fmt = d => d.toLocaleDateString('sv-SE') + ' ' + d.toTimeString().slice(0, 8);
const solarAnfragen = [];
const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/estimate/')) {
        solarAnfragen.push(req.url);
        return res.end(JSON.stringify({ result: { watts: { [fmt(t1)]: 8000, [fmt(t2)]: 10000 }, watt_hours_period: { [tag(0, 10)]: 3000, [tag(0, 23)]: 1000, [tag(1, 12)]: 2500 } } }));
    }
    if (req.url === '/pollen') return res.end(JSON.stringify({ last_update: new Date().toLocaleDateString('sv-SE') + ' 11:00 Uhr', next_update: 'morgen', content: [
        { region_id: 120, partregion_id: 122, partregion_name: 'Donauniederungen', Pollen: { Hasel: { today: '1-2', tomorrow: '2', dayafter_to: '1' }, Erle: { today: '0', tomorrow: '0-1', dayafter_to: '0' } } }] }));
    res.statusCode = 404; res.end('{}');
});

const states = {}, objs = { 'system.config': { common: { latitude: 49.5, longitude: 11.1 } } }, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.test.0') => { states[id] = { val, ack, ts: Date.now(), lc: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || (objs[id].type || 'state') === type)) r[id] = objs[id]; return r; },
    async getForeignObjectAsync(id) { return objs[id] || null; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const E = 'e3dc-rscp.0.EMS', PR = 'smarthome-dashboard.0.probe';

srv.listen(18095, async () => {
    // Stand der Scripts
    setS('0_userdata.0.Energie.Heute.PV', 5.5); setS('0_userdata.0.Energie.Datum', new Date().toLocaleDateString('sv-SE'));
    setS('0_userdata.0.Abregelung.Jahr_kWh', 42.1); setS('0_userdata.0.Abregelung.Gesamt_kWh', 99.9);
    setS(E + '.POWER_PV', 7000); setS(E + '.POWER_HOME', 1500); setS(E + '.POWER_GRID', -9900); setS(E + '.POWER_BAT', 0); setS(E + '.BAT_SOC', 100); setS(E + '.DERATE_AT_POWER_VALUE', 9919);
    setS('mqtt.1.evcc.loadpoints.1.chargePower', 500); setS('parser.0.Brennraumtemperatur', '75,5');

    const cfg = { datenProbe: true, kaminAussen: 'test.0.aussen', _solarApi: 'http://127.0.0.1:18095', _pollenUrl: 'http://127.0.0.1:18095/pollen', _energieTakt: 0.05, _abregTakt: 0.05,
        solarFlaechen: [{ name: 'Südwest', neigung: 42, ausrichtung: 45, kwp: 9.72 }, { name: 'Nordost', neigung: 42, ausrichtung: -135, kwp: 4.455 }],
        energieWallbox: 'mqtt.1.evcc.loadpoints.1.chargePower', pollenRegion: 122 };
    const S = new SolarPrognose(adapter, cfg), EN = new EnergieBilanz(adapter, cfg), A = new Abregelung(adapter, cfg, S), P = new Pollen(adapter, cfg), K = new Kaminofen(adapter, cfg);
    M = [S, EN, A, P, K];
    for (const m of M) ok(await m.start(), m.name + ' gestartet (Probe)');
    await warte(3200);
    // Solar
    ok(solarAnfragen.length === 2 && /\/estimate\/49\.5000\/11\.1000\/42\/45\/9\.72/.test(solarAnfragen[0]), 'Solar: je Fläche eine Anfrage mit Standort, Neigung, Ausrichtung, kWp');
    ok(states[PR + '.Solar.Heute_kWh'].val === 8 && states[PR + '.Solar.Morgen_kWh'].val === 5, 'Solar: heute 8 kWh, morgen 5 kWh (beide Flächen summiert)');
    ok(!states['0_userdata.0.Solar.Heute_kWh'], 'Solar: Script-Datenpunkte unberührt');
    // Energie
    ok(states[PR + '.Energie.Heute.PV'].val > 5.5 && states['0_userdata.0.Energie.Heute.PV'].val === 5.5, 'Energie: Probe übernimmt 5,5 kWh vom Script und zählt weiter');
    ok(EN.summe.Einspeisung > 0 && EN.summe.Wallbox > 0 && Math.abs(EN.summe.Hausverbrauch / EN.summe.Wallbox - 2) < 0.1, 'Energie: Einspeisung und Wallbox gezählt, Haus ohne Wallbox (1000 W : 500 W)');
    { EN.eimer = { min: -5, pv: 3000, home: 1000, n: 2 }; await EN.takt(); const v = JSON.parse(states[PR + '.Energie.Heute.Verlauf'].val);
      ok(v.some(x => x[0] === -5 && x[1] === 1500 && x[2] === 500) && states[PR + '.Energie.Gestern.Verlauf'], 'Energie: Tagesverlauf in 5-Minuten-Schritten (PV/Haus)'); }
    // Abregelung
    ok(states[PR + '.Abregelung.Aktiv'].val === true && states[PR + '.Abregelung.Heute_Minuten'].val > 0, 'Abregelung: Einspeisung an der Grenze erkannt');
    ok(states[PR + '.Abregelung.Jahr_kWh'].val > 42.1 && states[PR + '.Abregelung.Gesamt_kWh'].val > 99.9, 'Abregelung: Verlust (Prognose ≈ 9 kW − 7 kW) zum Jahres-/Gesamtstand des Scripts addiert');
    setS(E + '.POWER_BAT', 2000); await warte(150);
    ok(states[PR + '.Abregelung.Aktiv'].val === false, 'Abregelung: Akku nimmt auf → keine Abregelung');
    tick(A, 0, 0); await warte(20);
    ok(states[PR + '.Abregelung.Heute_kWh'].val === 0 && JSON.parse(states[PR + '.Abregelung.Verlauf'].val).length === 1, 'Abregelung: Tageswechsel → Verlauf, Heute auf 0');
    // Pollen
    const j = JSON.parse(states[PR + '.Pollen.json'].val);
    ok(j.region === 'Donauniederungen' && j.pollen.Hasel.heute === '1-2' && states[PR + '.Pollen.Erle.morgen'].val === '0-1', 'Pollen: Region 122, Hasel heute 1-2, Erle morgen 0-1');
    // Kaminofen
    ok(JSON.parse(states[PR + '.Kaminofen.Verlauf_Brennraum'].val)[0][1] === 76 && states[PR + '.Kaminofen.Max_Heute'].val === 76, 'Kaminofen: Messwert „75,5“ gespeichert');
    setS('parser.0.Kaminzug', -22.4); setS('test.0.aussen', -3); await warte(10);
    setS('parser.0.Brennraumtemperatur', 210); tick(K, 14, 2); await warte(20);
    ok(states[PR + '.Kaminofen.Angeheizt_Um'].val > 0 && states[PR + '.Kaminofen.Max_Heute'].val === 210, 'Kaminofen: Anheizen erkannt, Tageshöchstwert');
    { const KP = PR + '.Kaminofen', ev = () => JSON.parse(states[KP + '.Ereignisse'].val).map(e => e[1]);
      ok(JSON.parse(states[KP + '.Brand_Aktuell'].val).max === 210, 'Kaminofen: laufender Brand angelegt');
      setS('parser.0.LED Status', 'Gruen blinkt'); await warte(10); setS('parser.0.LED Status', 'Gruen'); await warte(10);
      setS('parser.0.LED Status', 'Gelb'); await warte(10); setS('parser.0.LED Status', 'Gelb blinkt'); await warte(10);
      setS('parser.0.Ofentür', 'zu'); await warte(10); setS('parser.0.Ofentür', 'auf'); await warte(10); setS('parser.0.Ofentür', 'zu'); await warte(10);
      ok(ev().join(',') === 'Regelbetrieb,Nachlegen,Letzte Möglichkeit,Tür auf,Tür zu', 'Kaminofen: Ereignisse ' + ev().join(','));
      ok(JSON.parse(states[KP + '.Brand_Aktuell'].val).nach === 1, 'Kaminofen: Nachlegen gezählt');
      const b = JSON.parse(states[KP + '.Brand_Aktuell'].val); b.s -= 3600; setS(KP + '.Brand_Aktuell', JSON.stringify(b));
      setS('parser.0.Brennraumtemperatur', 50); tick(K, 15, 2); await warte(20);
      const br = JSON.parse(states[KP + '.Braende'].val);
      ok(br.length === 1 && br[0].max === 210 && br[0].nach === 1 && br[0].e - br[0].s >= 3600 && states[KP + '.Brand_Aktuell'].val === '', 'Kaminofen: Brand abgeschlossen und gespeichert');
      ok(br[0].zmax === 22.4 && br[0].zmit === 22.4 && br[0].aussen === -3, 'Kaminofen: Zug ' + br[0].zmax + '/' + br[0].zmit + ' Pa und draußen ' + br[0].aussen + ' °C im Brand gespeichert');
      ok(states[KP + '.Asche_Geleert'] && states[KP + '.Asche_Geleert'].val === 0, 'Kaminofen: Asche_Geleert angelegt'); }
    for (const m of M) await m.stop();

    const dir = process.argv[2];
    if (dir) {
        const r = f => fs.readFileSync(path.join(dir, f), 'utf8');
        const n = datenAusScripten({ solar: r('Solar_Prognose.js'), energie: r('Energie_Tagesbilanz.js'), abreg: r('Abregelung_Waechter.js'), pollen: r('DWD_Pollenflug.js'), kamin: r('Kaminofen_Verlauf.js') });
        console.log(JSON.stringify(n));
        ok(n.solarFlaechen.length === 2 && n.solarFlaechen[1].ausrichtung === -135 && n.pollenRegion === 122 && n.abregToleranz === 96 && n.kaminAnheizGrad === 80 && n.e3dcEms === 'e3dc-rscp.0.EMS', 'aus Scripts: Flächen, Region, Toleranz, Anheizgrenze, E3DC');
    }
    console.log('\n' + logs.join('\n'));
    srv.close(); process.exit(0);
});
