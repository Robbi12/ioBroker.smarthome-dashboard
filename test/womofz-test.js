// Testet lib/womofahrzeug.js – Zeiten stark verkürzt (Takt 0.001: 1 Min → 60 ms). Namen und Orte sind erfunden.
const { WomoFahrzeug } = require('../lib/womofahrzeug');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], tg = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.x.0') => { states[id] = { val, ack, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async getForeignObjectAsync(id) { return id === 'system.config' ? { common: { latitude: 48.0, longitude: 11.0 } } : objs[id] || null; },
    sendTo(inst, cmd, msg) { tg.push(msg); },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const Q = 'mqtt.1.womo.fahrzeug', F = '0_userdata.0.Wohnmobil.Fahrzeug', W = '0_userdata.0.Wohnmobil.Waechter', A = '0_userdata.0.Anwesenheit.Anna', B = '0_userdata.0.Anwesenheit.Ben';
let vals = {};
const sende = (neu, demo = false) => { Object.assign(vals, neu); const ts = {}; const t = Date.now(); Object.keys(vals).forEach(k => ts[k] = t);
    setS(Q, JSON.stringify({ state: 'ok', demo, seen: t, tankMax: 90, vals, ts, gesendet: t })); };
const neueTg = n => tg.slice(n).map(m => m.text);
(async () => {
    setS(A, true); setS(B, true);
    setS(W + '.Scharf', true); setS(W + '.Werkstatt', false); setS(W + '.Abstellort', JSON.stringify({ lat: 48.0, lon: 11.0, seit: Date.now() }));
    const FZ = new WomoFahrzeug(adapter, { womoPersonen: `${A}, ${B}`, _womoTakt: 0.001 });
    M.push(FZ); ok(await FZ.start(), 'Start');
    ok(FZ.quelle === Q && /noch nicht vorhanden/.test(logs.join('\n')), 'Quelle noch nicht da → Standard mqtt.1.womo.fahrzeug, Hinweis im Log');

    // Testwerte aus Node-RED: anzeigen, aber nie melden
    let n = tg.length;
    sende({ km: 56655, tank: 10, vbat: 11.0, ign: false, doorBody: false, outTemp: 0.5, serviceKm: -50 }, true); await warte(50);
    sende({ doorBody: true }, true); await warte(50);
    const j = JSON.parse(states[F + '.json'].val);
    ok(j.state === 'ok' && j.demo === true && states[F + '.km'].val === 56655 && states[F + '.tankProzent'].val === 11, 'Testwerte → Datenpunkte und JSON fürs Dashboard');
    ok(tg.length === n && states[F + '.Alarm'].val === false, 'Testwerte → keine Meldung, kein Alarm');
    setS(Q, JSON.stringify({ state: 'none' })); await warte(30);
    ok(JSON.parse(states[F + '.json'].val).state === 'none', 'Testwerte gelöscht → „keine Daten“');

    // echte Werte, Wohnmobil zu Hause abgestellt
    vals = {}; sende({ km: 56700, tank: 60, vbat: 12.6, ign: false, doorDriver: false, doorPassenger: false, doorBody: false, hood: false, handbrake: true, serviceKm: 640, oilKm: 5000, outTemp: 9 }); await warte(50);
    ok(tg.length === n, 'erster echter Stand: Service in 640 km, aber beim Start keine Meldung');
    sende({ doorBody: true }); await warte(50);
    ok(tg.length === n && states[F + '.Alarm'].val === false, 'Aufbautür auf, beide zu Hause → kein Alarm');
    sende({ doorBody: false }); await warte(30);
    setS(A, false); setS(B, false); await warte(30);
    sende({ doorBody: true }); await warte(50);
    ok(states[F + '.Alarm'].val === true && /ALARM Wohnmobil: Aufbautür geöffnet/.test(neueTg(n)[0] || '') && tg[n].reply_markup.inline_keyboard[0][0].callback_data === 'womo_werkstatt', 'niemand zu Hause, Aufbautür geht auf → sofort ALARM mit Werkstatt-Knopf');
    n = tg.length; sende({ hood: true }); await warte(50);
    ok(tg.length === n, 'Alarm läuft → keine zweite Alarm-Nachricht');
    setS(A, true); await warte(50);
    ok(states[F + '.Alarm'].val === false, 'Anna kommt heim → Alarm aus');
    sende({ doorBody: false, hood: false }); setS(A, false); await warte(30);
    sende({ ign: true }); await warte(50);
    ok(/Zündung eingeschaltet/.test(neueTg(n).join('\n')), 'niemand zu Hause, Zündung an → ALARM „Zündung eingeschaltet“');
    setS(W + '.Werkstatt', true); await warte(50);
    ok(states[F + '.Alarm'].val === false, 'Werkstatt → Alarm aus');
    n = tg.length; sende({ ign: false }); await warte(20); sende({ doorDriver: true }); await warte(50);
    ok(tg.length === n, 'Werkstatt: Tür auf → nichts');
    setS(W + '.Werkstatt', false); sende({ doorDriver: false }); setS(A, true); setS(B, true); await warte(30);

    // Abstellen: nach 10 Min Tür offen, Handbremse gelöst, Tank knapp
    n = tg.length; sende({ ign: true, tank: 10 }); await warte(30); sende({ ign: false, doorBody: true, handbrake: false }); await warte(300);
    ok(tg.length === n, 'gerade abgestellt → noch kein Hinweis');
    await warte(500);
    const ab = neueTg(n).join('\n');
    ok(/abgestellt: Aufbautür offen, Handbremse gelöst, Tank nur noch 11 %/.test(ab), 'nach 10 Min: Aufbautür offen, Handbremse gelöst, Tank knapp');
    await warte(200); ok(tg.length === n + 1, 'Abstell-Hinweis nur einmal');
    sende({ doorBody: false, handbrake: true, tank: 60 });

    // Starterbatterie
    n = tg.length; sende({ vbat: 11.8 }); await warte(900);
    ok(tg.length === n, 'Starterbatterie schwach, aber noch keine 30 Min');
    await warte(1200); sende({ vbat: 11.7 }); await warte(100);
    ok(/Starterbatterie nur noch 11,[78] V/.test(neueTg(n).join('\n')), 'nach 30 Min → Hinweis Starterbatterie');
    const nb = tg.length; sende({ vbat: 11.6 }); await warte(150); ok(tg.length === nb, 'Starterbatterie: höchstens einmal am Tag');

    // Service / Öl
    n = tg.length; sende({ serviceKm: -20 }); await warte(50);
    ok(/Service ist seit 20 km überfällig/.test(neueTg(n).join('\n')), 'Service überfällig → einmal melden');
    sende({ serviceKm: -25 }); await warte(50); ok(tg.length === n + 1, 'weiter überfällig → nicht erneut');
    sende({ oilKm: 900 }); await warte(50); ok(/Ölwechsel in 900 km fällig/.test(neueTg(n).join('\n')), 'Ölwechsel bald → melden');

    // Frost
    n = tg.length; sende({ outTemp: 1.5 }); await warte(50);
    ok(/Außentemperatur 1,5 °C – Frostgefahr/.test(neueTg(n).join('\n')), 'Frost → Hinweis');
    sende({ outTemp: 0.5 }); await warte(50); ok(tg.length === n + 1, 'weiter kalt → kein zweiter Hinweis');
    sende({ outTemp: 9 }); await warte(30); sende({ outTemp: 2 }); await warte(50); ok(tg.length === n + 2, 'nach Tauwetter wieder kalt → neuer Hinweis');
    ok(JSON.parse(states[F + '.Gemeldet'].val).frost === true, 'gemeldete Hinweise überleben einen Neustart (Datenpunkt Gemeldet)');
    await FZ.stop();
    console.log('ALLE TESTS OK'); process.exit(0);
})().catch(e => fail(e.stack));
