// Testet lib/womowaechter.js – Zeiten stark verkürzt (Takt 0.001: 1 Min → 60 ms). Namen und Orte sind erfunden.
const { WomoWaechter } = require('../lib/womowaechter');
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
const T = 'traccar.0.devices.7', W = '0_userdata.0.Wohnmobil.Waechter', A = '0_userdata.0.Anwesenheit.Anna', B = '0_userdata.0.Anwesenheit.Ben', REQ = 'telegram.0.communicate.request';
const pos = (lat, lon, ign = false, spd = 0) => { setS(T + '.latitude', lat); setS(T + '.longitude', lon); setS(T + '.ignition', ign); setS(T + '.motion', spd > 0); setS(T + '.speed', spd); setS(T + '.last_update', Date.now()); };
const letzte = () => tg[tg.length - 1] || {};
(async () => {
    pos(48.0, 11.0); setS(A, true); setS(B, true); setS(REQ, '');
    const WW = new WomoWaechter(adapter, { womoPersonen: `${A}, ${B}`, womoPruefMin: 10, _womoTakt: 0.001 });
    M.push(WW); ok(await WW.start(), 'Start, Tracker ' + WW.T + ' automatisch gefunden');
    await warte(300);
    ok(states[W + '.Scharf'].val === true && JSON.parse(states[W + '.Abstellort'].val).lat === 48.0, 'abgestellt → scharf, Abstellort gemerkt');
    // gemeinsame Abfahrt: Anwesenheit meldet nach ein paar Minuten „weg“ → kein Alarm
    let n = tg.length; pos(48.0, 11.0, true, 0); await warte(30); pos(48.01, 11.0, true, 50); await warte(200);
    ok(states[W + '.Alarm'].val === false && states[W + '.Status'].val === 'bewegt sich – prüfe Anwesenheit' && tg.length === n, 'Abfahrt, beide noch „zu Hause“ → erst abwarten, keine Nachricht');
    setS(A, false); await warte(30);
    ok(states[W + '.Alarm'].val === false && /jemand fährt/.test(states[W + '.Status'].val) && tg.length === n, 'Anna nach 3 Min „unterwegs“ → eigene Fahrt, kein Alarm');
    await warte(700); ok(states[W + '.Alarm'].val === false && tg.length === n, 'auch nach der Prüfzeit kein Alarm');
    pos(48.5, 11.5, false, 0); await warte(300);
    ok(states[W + '.Scharf'].val === true && JSON.parse(states[W + '.Abstellort'].val).lat === 48.5, 'unterwegs abgestellt → scharf am neuen Ort');
    // Rückkehr nach Hause
    pos(48.5, 11.5, true, 50); await warte(30); pos(48.0, 11.0, false, 0); await warte(30); setS(A, true); await warte(300);
    // Landstrom angesteckt: Tracker meldet „Zündung an“, alle zu Hause, Wohnmobil steht → auch nach der Prüfzeit kein Alarm
    n = tg.length; pos(48.0, 11.0, true, 0); await warte(900);
    ok(states[W + '.Alarm'].val === false && tg.length === n && states[W + '.Scharf'].val === true, 'Landstrom (nur Zündung an, steht) → nach der Prüfzeit kein Alarm');
    pos(48.0, 11.0, false, 0); await warte(50);
    // Diebstahl: beide zu Hause, Wohnmobil fährt weg
    ok(JSON.parse(states[W + '.Abstellort'].val).lat === 48.0 && states[W + '.Scharf'].val === true, 'zu Hause abgestellt → scharf');
    n = tg.length; pos(48.0, 11.0, true, 0); await warte(30); pos(48.03, 11.0, true, 60); await warte(400);
    ok(tg.length === n, 'Diebstahl: in den ersten Minuten noch keine Nachricht');
    await warte(400);
    ok(states[W + '.Alarm'].val === true && /ALARM/.test(tg[n].text) && /Anna und Ben zu Hause/.test(tg[n].text) && tg[n].reply_markup.inline_keyboard[0][0].callback_data === 'womo_werkstatt', 'nach der Prüfzeit beide noch zu Hause → ALARM mit Knopf „Werkstatt“');
    const n2 = tg.length; pos(48.06, 11.0, true, 70); await warte(250);
    ok(tg.length > n2 && /unterwegs/.test(letzte().text), 'Alarm läuft → Standort wird weitergemeldet');
    setS(REQ, '[Anna]womo_werkstatt'); await warte(120);
    ok(states[W + '.Werkstatt'].val === true && states[W + '.Alarm'].val === false && states[W + '.Scharf'].val === false, 'Knopf „Werkstatt“ → Alarm aus, nicht scharf');
    pos(48.1, 11.1, true, 60); await warte(100); ok(states[W + '.Alarm'].val === false, 'Werkstatt-Fahrt → kein Alarm');
    pos(48.0, 11.0, false, 0); await warte(250); setS(W + '.Werkstatt', false, false, 'system.adapter.web.0'); await warte(300);
    ok(states[W + '.Scharf'].val === true && states[W + '.Alarm'].val === false && JSON.parse(states[W + '.Abstellort'].val).lat === 48.0, 'Werkstatt aus → scharf am aktuellen Ort, kein Fehlalarm');
    // Abschleppen ohne Zündung
    n = tg.length; pos(48.02, 11.0, false, 0); await warte(30); pos(48.04, 11.0, false, 0); await warte(800);
    ok(/ALARM/.test((tg[n] || {}).text) && /km vom Abstellort/.test(tg[n].text), 'ohne Zündung weggebracht → Alarm');
    await warte(400);
    ok(states[W + '.Alarm'].val === false && /steht jetzt wieder/.test(letzte().text), 'nach 10 Min Ruhe → „steht jetzt wieder“ mit Ort');
    // beide in der Arbeit, Wohnmobil steht zu Hause → sofort Alarm
    pos(48.0, 11.0, false, 0); await warte(300); await warte(400);
    setS(A, false); setS(B, false); await warte(30);
    ok(states[W + '.Scharf'].val === true && JSON.parse(states[W + '.Abstellort'].val).lat === 48.0, 'wieder zu Hause abgestellt, beide in der Arbeit');
    n = tg.length; pos(48.0, 11.0, true, 0); await warte(60);
    ok(states[W + '.Alarm'].val === false && tg.length === n, 'nur „Zündung an“ ohne Bewegung (z. B. Landstrom hebt die Bordspannung) → kein Alarm');
    pos(48.0, 11.0, true, 15); await warte(60);
    ok(states[W + '.Alarm'].val === true && /nicht daheim/.test((tg[n] || {}).text), 'fährt los, niemand zu Hause → sofort ALARM ohne Wartezeit');
    setS(REQ, '[Ben]womo_werkstatt'); await warte(120); setS(W + '.Werkstatt', false, false, 'system.adapter.web.0'); await warte(400);
    // unterwegs abgestellt (Campingplatz) und alle unterwegs → kein Sofort-Alarm
    pos(48.0, 11.0, true, 0); await warte(30); pos(49.0, 12.0, false, 0); await warte(400);
    ok(JSON.parse(states[W + '.Abstellort'].val).lat === 49.0, 'auf dem Campingplatz abgestellt');
    n = tg.length; pos(49.0, 12.0, true, 0); await warte(60);
    ok(states[W + '.Alarm'].val === false && tg.length === n, 'Campingplatz, alle unterwegs → kein Sofort-Alarm (ihr seid ja dort)');
    // Werkstatt vergessen: Wohnmobil wieder zu Hause, „Werkstatt“ seit 3 Tagen an → Erinnerung mit Knopf
    setS(W + '.Werkstatt', true, false, 'system.adapter.web.0'); states[W + '.Werkstatt'].lc = Date.now() - 4 * 86400 * 1000 * 0.001;
    pos(49.0, 12.0, true, 0); await warte(30); pos(48.0, 11.0, false, 0); await warte(400);
    const er = tg.filter(m => /Werkstatt“ ist aber seit/.test(m.text)).pop();
    ok(er && er.reply_markup.inline_keyboard[0][0].callback_data === 'womo_zurueck', 'Werkstatt seit Tagen an, Wohnmobil zu Hause → Erinnerung mit Knopf');
    setS(REQ, '[Anna]womo_zurueck'); await warte(150);
    ok(states[W + '.Werkstatt'].val === false && /wieder aktiv/.test(letzte().text), 'Knopf „Werkstatt beenden“ → Wächter wieder aktiv');
    // Neustart mit hängendem Alarm (Wohnmobil steht, Zündung/Bewegung bleiben hängen) → keine „unterwegs“-Meldung, nach 10 Min Ruhe aus
    WW.gestoppt = true; await warte(50);
    setS(W + '.Alarm', true); setS(T + '.motion', true); setS(T + '.last_update', Date.now());
    n = tg.length; const W2 = new WomoWaechter(adapter, { womoPersonen: `${A}, ${B}`, womoPruefMin: 10, _womoTakt: 0.001 }); M.push(W2); await W2.start();
    const tick = setInterval(() => setS(T + '.last_update', Date.now()), 100); await warte(300);
    ok(!tg.slice(n).some(m => /unterwegs/.test(m.text)), 'Neustart mit altem Alarm → keine „Wohnmobil unterwegs“-Meldung');
    await warte(600); clearInterval(tick);
    ok(states[W + '.Alarm'].val === false && /steht jetzt wieder/.test(letzte().text), 'Position 10 Min unverändert (Bewegung hängt) → Alarm aus');
    setS(T + '.motion', false);
    // Tracker still
    setS(T + '.last_update', Date.now() - 30 * 3600000); await warte(100);
    ok(tg.some(m => /meldet sich seit 30 Stunden/.test(m.text)), 'Tracker 30 h still → Warnung');
    await WW.stop();
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
