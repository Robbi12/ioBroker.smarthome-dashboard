// Testet lib/sicherung.js: nächtliche Sicherung mit 7 Ständen, „vorher“, Übersicht
const { Sicherung, umfang } = require('../lib/sicherung');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const st = {}, objs = {}, logs = [];
const a = { log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m) },
    async setObjectNotExistsAsync(id, o) { objs[id] = objs[id] || o; }, async getStateAsync(id) { return st[id] || null; },
    async setStateAsync(id, val, ack) { st[id] = { val, ack, ts: Date.now() }; } };
(async () => {
    const S = new Sicherung(a);
    await S.start();
    ok(objs['dashboard.sicherung.7'] && objs['dashboard.sicherung.vorher'].common.write === true, 'Datenpunkte angelegt');
    ok(!st['dashboard.sicherung.1'] || !st['dashboard.sicherung.1'].val, 'ohne Anpassungen keine Sicherung');
    const A = n => JSON.stringify({ tabs: { start0: { title: 'Start ' + n } }, seitenNeu: [{ id: 's1', title: 'Garten' }], kachelnNeu: { k1: {}, k2: {} } });
    st['dashboard.anpassungen'] = { val: A(1) };
    await S.nacht();
    ok(JSON.parse(st['dashboard.sicherung.1'].val).anpassungen.tabs.start0.title === 'Start 1', 'erster Stand gesichert');
    await S.nacht();
    ok(!st['dashboard.sicherung.2'].val, 'unverändert → kein neuer Stand');
    for (let i = 2; i <= 9; i++) { st['dashboard.anpassungen'] = { val: A(i) }; await S.nacht(); }
    ok(JSON.parse(st['dashboard.sicherung.1'].val).anpassungen.tabs.start0.title === 'Start 9' && JSON.parse(st['dashboard.sicherung.7'].val).anpassungen.tabs.start0.title === 'Start 3', '7 Stände, ältere rücken nach');
    st['dashboard.sicherung.vorher'] = { val: JSON.stringify({ datum: 1, anpassungen: { tabs: { a: {} } } }) };
    S.stateChange('smarthome-dashboard.0.dashboard.sicherung.vorher'); await new Promise(r => setTimeout(r, 30));
    const l = JSON.parse(st['dashboard.sicherungen'].val);
    ok(l.length === 8 && l[0].nr === 'vorher' && l[1].nr === '1' && l[1].seiten === 1 && l[1].kacheln === 2, 'Übersicht: vorher + 7 Stände mit Umfang');
    ok(umfang(A(1)).aenderungen === 4, 'Umfang zählt Änderungen');
    S.stop(); process.exit(0);
})().catch(e => fail(e.stack));
