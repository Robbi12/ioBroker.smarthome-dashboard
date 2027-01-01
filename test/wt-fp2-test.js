// Testet die Tablet-Zone mit FP2 (HomeKit) + FP400 in lib/wandtablet.js – erfundene Geräte-IDs, Takt 0.01.
const { Wandtablet, wandtabletAusScripten } = require('../lib/wandtablet');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], befehle = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, from = 'system.adapter.x.0', ts) => { states[id] = { val, ack: true, ts: ts || Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val) { befehle.push([id, val]); setS(id, val, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const F = 'fullybrowser.0.Tablet_Panel.', MQ = 'mqtt.2.zigbee2mqtt.FP400', Z = '0_userdata.0.FP400.';
const HK = 'homekit-controller.0.IP-AA:BB:CC:DD:EE:FF.1', FP2 = HK + '.sensor-occupancy-11.occupancy-detected', LUX = HK + '.sensor-light-12.light-level-current', CONN = 'homekit-controller.0.info.connection';
const meld = o => setS(MQ, JSON.stringify(o));
const cmd = (c, v) => befehle.filter(b => b[0] === F + 'Commands.' + c && (v === undefined || b[1] === v));
(async () => {
    ['screenOn', 'stopScreensaver', 'triggerMotion', 'screenBrightness', 'forceSleep'].forEach(c => setS(F + 'Commands.' + c, false));
    setS(F + 'Info.isInScreensaver', false); setS(F + 'Info.batteryLevel', 50);
    setS(FP2, 0); setS(LUX, 25); setS(CONN, true);
    meld({ occupancy_3: false, targets: [], illuminance_2: 300 });
    const W = new Wandtablet(adapter, { wtProbe: false, _wtTakt: 0.01, wtMqtt: MQ, wtFp2Zone: FP2, wtFp2Lux: LUX, wtLadeAn: false, wtAppsAn: false, wtAnrufWecken: false });
    M.push(W); ok(await W.start(), 'Start');
    ok(W.c.fp2Conn === CONN, 'Verbindungs-Datenpunkt aus der Instanz des FP2 abgeleitet');
    ok(/Tablet-Zone über FP2 \+ FP400 über MQTT \(Helligkeit vom FP2\)/.test(logs.join('\n')), 'Log: beide Quellen, Helligkeit vom FP2');
    ok(states[Z + 'Tablet_Zone'].val === false && states[Z + 'Helligkeit'].val === 25, 'Start: niemand da, Helligkeit 25 lx vom FP2 (nicht 300 vom FP400)');
    meld({ illuminance_2: 500 }); await warte(10); ok(states[Z + 'Helligkeit'].val === 25, 'FP400-Helligkeit wird ignoriert');

    // FP2 allein weckt (z. B. 3 Personen am Esstisch, FP400 meldet nichts mehr)
    meld({ occupancy_3: false, targets: [{ x: -300, y: 240 }, { x: -250, y: 260 }, { x: -200, y: 230 }] });
    setS(FP2, 1); await warte(10);
    ok(states[Z + 'Tablet_Zone'].val === true && states[Z + 'Quelle'].val === 'FP2', 'FP2 meldet Zone → Tablet_Zone true, Quelle FP2');
    ok(cmd('screenOn', true).length && cmd('screenBrightness', 30).length, 'Tablet geweckt, 25 lx → Helligkeit 30');
    // FP400 kommt dazu
    meld({ targets: [{ x: 10, y: 40 }] }); await warte(10);
    ok(states[Z + 'Quelle'].val === 'FP2 + Positionen', 'FP400-Positionen dazu → Quelle „FP2 + Positionen“');
    // FP2 geht, FP400 sieht noch jemanden → bleibt wach
    setS(FP2, 0); await warte(10);
    ok(states[Z + 'Tablet_Zone'].val === true && states[Z + 'Quelle'].val === 'Positionen', 'FP2 weg, FP400 sieht noch jemanden → bleibt true');
    meld({ targets: [{ x: 10, y: 200 }] }); await warte(60);
    ok(states[Z + 'Tablet_Zone'].val === false && states[Z + 'Quelle'].val === '', 'keiner mehr → false, Quelle leer');

    // homekit-controller getrennt: hängender FP2-Wert hält das Tablet nicht wach
    setS(FP2, 1); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true, 'FP2 wieder belegt → true');
    setS(CONN, false); await warte(10);
    ok(states[Z + 'Tablet_Zone'].val === false && logs.some(l => /homekit-controller getrennt/.test(l)), 'homekit-controller getrennt → FP2 zählt nicht, Zone false, Warnung');
    setS(CONN, true); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true, 'wieder verbunden, FP2 noch belegt → true');
    setS(FP2, 0); await warte(10);

    // Sensor-Zone des FP400 zusammen mit FP2
    meld({ occupancy_3: true, targets: [{ x: -300, y: 240 }, { x: -250, y: 260 }, { x: -200, y: 230 }] }); await warte(10); setS(FP2, true); await warte(10);
    ok(states[Z + 'Quelle'].val === 'FP2 + Sensor-Zone', 'Quelle „FP2 + Sensor-Zone“ (FP2 auch als true statt 1)');
    await W.stop();

    // nur FP2, ohne FP400
    for (const k of Object.keys(states)) if (k.startsWith(Z)) delete states[k];
    setS(FP2, 0); logs.length = 0;
    const W2 = new Wandtablet(adapter, { wtProbe: false, _wtTakt: 0.01, wtMqtt: '', wtZ2m: '', wtFp2Zone: FP2, wtLadeAn: false, wtAppsAn: false, wtAnrufWecken: false });
    M = [W2]; ok(await W2.start(), 'Start nur mit FP2');
    setS(FP2, 1); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true && states[Z + 'Quelle'].val === 'FP2', 'nur FP2 → funktioniert allein');
    await W2.stop();

    // immer die neueste Zone: FP2 hat Zone in der Aqara-App neu gespeichert → neuer Sensor mit höherer Nummer
    const Z3 = HK + '.sensor-occupancy-13.occupancy-detected', Z4 = HK + '.sensor-occupancy-14.occupancy-detected', RAUM = HK + '.sensor-occupancy-10.occupancy-detected';
    const NR = k => HK + '.sensor-occupancy-' + k + '.C8622A33-826A-4DD3-9BE9-D496361F29BB';
    for (const k of Object.keys(states)) if (k.startsWith(Z)) delete states[k];
    setS(RAUM, true); setS(NR(10), 0); setS(FP2, 0); setS(NR(11), 1); setS(Z3, 0); setS(NR(13), 3); logs.length = 0;
    const W3 = new Wandtablet(adapter, { wtProbe: false, _wtTakt: 0.001, wtMqtt: '', wtZ2m: '', wtFp2Zone: FP2, wtFp2Neueste: true, wtLadeAn: false, wtAppsAn: false, wtAnrufWecken: false });
    M = [W3]; ok(await W3.start(), 'Start mit „neueste Zone“');
    ok(W3.c.fp2 === Z3 && logs.some(l => /neueste Zone \(Nr\. 3\)/.test(l)), 'beim Start: eingetragen ist Nr. 1, genommen wird die neueste (Nr. 3), nicht der ganze Raum (Nr. 0)');
    setS(FP2, 1); await warte(10); ok(states[Z + 'Tablet_Zone'].val === false, 'alter Sensor → wird nicht mehr beachtet');
    setS(Z3, 1); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true, 'neuer Sensor → weckt');
    setS(Z3, 0); await warte(10);
    setS(Z4, 0); setS(NR(14), 4); await warte(400);
    ok(W3.c.fp2 === Z4 && logs.some(l => /neue Zone \(Nr\. 4\)/.test(l)), 'Zone im Betrieb neu gespeichert → nach spätestens 5 Min automatisch gewechselt');
    setS(Z4, 1); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true, 'neuester Sensor weckt');
    await W3.stop();

    // Einstellungen aus dem Script übernehmen
    const src = `const NUTZE_FP2 = true;\nconst FP2_ZONE = '${FP2}';\nconst FP2_LUX = '${LUX}';\nconst FP2_VERBINDUNG = '${CONN}';\nconst NUTZE_FP400 = true;\nconst QUELLE_MQTT = '${MQ}';\nconst FP400 = 'zigbee2mqtt.0.0x0000000000000001';\nconst Y_MAX = 70;\nconst X_MAX = 70;\nconst HELLIGKEIT_VON = 'FP2';\nconst DP_ZONE = '0_userdata.0.FP400.Tablet_Zone';`;
    const n = wandtabletAusScripten({ zone: src });
    ok(n.wtFp2Zone === FP2 && n.wtFp2Lux === LUX && n.wtFp2Verbindung === CONN && n.wtLuxVon === 'FP2' && n.wtMqtt === MQ, 'Script-Übernahme liest FP2, Helligkeit und MQTT');
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
