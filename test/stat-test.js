// Testet lib/tavascan_statistik.js (Zeiten verkürzt). Aufruf: node test/stat-test.js [Ordner mit den bisherigen Scripts]
const fs = require('fs'), path = require('path');
const { Basis } = require('../lib/basis');
const { TavascanStatistik, statistikAusScript, dauerText } = require('../lib/tavascan_statistik');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const takte = []; Basis.prototype.minutenTakt = function (fn) { takte.push({ m: this, fn }); };

const states = {}, objs = {}, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.mqtt.1') => { const alt = states[id]; states[id] = { val, ack, ts: Date.now(), lc: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || (objs[id].type || 'state') === type)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const LP = 'mqtt.1.evcc.loadpoints.1', T = '0_userdata.0.Tavascan', PT = 'smarthome-dashboard.0.probe.Tavascan';

(async () => {
    ok(dauerText(59) === '0 Minuten' && dauerText(61) === '1 Minute' && dauerText(3600) === '1 Stunde' && dauerText(8460) === '2 Stunden 21 Minuten', 'Dauer-Texte wie im Script');
    // Stand des Scripts
    setS(T + '.kWh_bis_Vormonat', 105.32); setS(T + '.Kosten_bis_Vormonat', 6.62); setS(T + '.kWh_Monat_Aktuell', 40); setS(T + '.Kosten_Monat_Aktuell', 4); setS(T + '.Dauer_Monat_Aktuell', 300);
    setS(LP + '.connected', false); setS(LP + '.charging', false); setS(LP + '.chargedEnergy', 0); setS(LP + '.sessionPrice', 0); setS(LP + '.chargePower', 0);
    setS('vw.0.rangeKm', 210);

    // ===== Probe =====
    const P = new TavascanStatistik(adapter, { statProbe: true, tavVwSoc: 'vw.0.soc', statVwReichweite: 'vw.0.rangeKm', _statTakt: 0.01 }); M = [P];
    ok(await P.start(), 'Start im Probebetrieb');
    ok(states[PT + '.kWh_Monat_Aktuell'].val === 40 && states[PT + '.Gesamt_kWh'].val === 145.32 && states[PT + '.Gesamt'].val === 10.62, 'Probe: Zählerstand vom Script übernommen, Gesamt = Historie + Monat');
    setS(T + '.mode_set', 'pv', false, 'system.adapter.web.0'); await warte(10);
    ok(logs.some(l => /Probe: würde evcc mode.set auf "pv"/.test(l)) && !states[LP + '.mode.set'], 'Probe: Modus-Tunnel nur gemeldet');
    await P.stop();

    // ===== Echtbetrieb =====
    logs.length = 0;
    const L = new TavascanStatistik(adapter, { statProbe: false, tavVwSoc: 'vw.0.soc', statVwReichweite: 'vw.0.rangeKm', _statTakt: 0.01 }); M = [L];
    ok(await L.start(), 'Start im Echtbetrieb');
    ok(states[T + '.Reichweite_km'].val === 210, 'Reichweite aus der VW-Cloud');
    setS(LP + '.connected', true); setS(LP + '.charging', true); setS(LP + '.chargePower', 7200); await warte(20);
    ok(states[T + '.ChargePower'].val === 7.2 && states[T + '.Ladegeschwindigkeit_kmh'].val === 43, 'Ladeleistung 7,2 kW → 43 km/h');
    setS(LP + '.chargedEnergy', 1000); setS(LP + '.sessionPrice', 0.05); await warte(5);   // erster Wert = Startpunkt
    setS(LP + '.chargedEnergy', 3500); setS(LP + '.sessionPrice', 0.30); await warte(20);
    ok(states[T + '.EnergieLadesession'].val === 2.5 && states[T + '.PreisLadesession'].val === 0.25, 'Session: 2,5 kWh (Wh-Werte umgerechnet), 0,25 €');
    ok(states[T + '.kWh_Monat_Aktuell'].val === 42.5 && states[T + '.Gesamt_kWh'].val === 147.82 && states[T + '.Gesamt'].val === 10.87, 'Monat und Gesamt mitgezählt');
    ok(states[T + '.Ersparnis_Ladesession'].val === 0.4, 'Ersparnis 2,5 kWh × 0,2582 € − 0,25 € = 0,40 €');
    setS(LP + '.chargedEnergy', 30000); await warte(10);
    ok(states[T + '.EnergieLadesession'].val === 2.5, 'Sprung > 5 kWh wird ignoriert');
    await warte(700);
    ok(states[T + '.Dauer_Monat_Aktuell'].val >= 301 && /^Aktuelle Ladung: \d+ Minute/.test(states[T + '.Jarvis_Ladedauer_Kombiniert'].val), 'Ladedauer läuft (Monat + Text)');
    setS(LP + '.charging', false); await warte(20);
    ok(/^Letzte Ladung: \d+ Minute/.test(states[T + '.Jarvis_Ladedauer_Kombiniert'].val) && states[T + '.Ladegeschwindigkeit_kmh'].val === 0, 'Ladeende: „Letzte Ladung …“, 0 km/h');
    setS(T + '.limitSoc_set', 80, false, 'system.adapter.web.0'); await warte(10);
    ok(states[LP + '.limitSoc.set'].val === 80 && states[LP + '.limitSoc.set'].ack === false, 'Tunnel: Limit 80 % an evcc');
    // Monatswechsel
    const d = new Date(2027, 0, 1, 0, 1); takte.filter(t => t.m === L).forEach(t => t.fn(0, 1, d.getDay(), d)); await warte(20);
    ok(states[T + '.kWh_Monat_Vormonat'].val === 42.5 && states[T + '.kWh_Monat_Aktuell'].val === 0 && states[T + '.kWh_bis_Vormonat'].val === 147.82 && states[T + '.Gesamt_kWh'].val === 147.82, 'Monatswechsel: Vormonat, Historie, Gesamt bleibt');
    // neues Anstecken → Session 0
    setS(LP + '.connected', false); setS(LP + '.connected', true); await warte(10);
    ok(states[T + '.EnergieLadesession'].val === 0 && states[T + '.PreisLadesession'].val === 0, 'neu angesteckt → Session auf 0');
    await L.stop();

    const dir = process.argv[2];
    if (dir) {
        const n = statistikAusScript(fs.readFileSync(path.join(dir, 'Tavascan_Statistiken.js'), 'utf8'));
        ok(n.statHausPreis === 0.2582 && n.statKmProKwh === 6 && n.statKmProProzent === 4.5 && /rangeKm$/.test(n.statVwReichweite) && n.tavPrefix === '0_userdata.0.Tavascan', 'aus Script: Preis, Faktoren, Reichweite, Ordner');
    }
    console.log('\n' + logs.join('\n'));
    process.exit(0);
})();
