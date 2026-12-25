// Testet lib/wandtablet.js – Zeiten verkürzt (Takt 0.01: 2 s → 20 ms, 10 s → 100 ms, 2 Min → 1,2 s, 58 s → 580 ms)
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
const F = 'fullybrowser.0.Tablet_Panel.', MQ = 'mqtt.2.zigbee2mqtt.FP400', LAD = 'shelly.1.lader.Switch', Z = '0_userdata.0.FP400.';
const cmd = (c, v) => befehle.filter(b => b[0] === F + 'Commands.' + c && (v === undefined || b[1] === v));
const meld = o => setS(MQ, JSON.stringify(o));
(async () => {
    ['screenOn', 'stopScreensaver', 'triggerMotion', 'screenBrightness', 'forceSleep', 'startApplication', 'toForeground'].forEach(c => setS(F + 'Commands.' + c, false));
    setS(F + 'Info.isInScreensaver', false); setS(F + 'Info.batteryLevel', 50); setS(LAD, false); setS('0_userdata.0.FullyBrowser.Sonos_App', false);
    meld({ occupancy_3: false, targets: [], illuminance_2: 12 });
    const W = new Wandtablet(adapter, { wtProbe: false, _wtTakt: 0.01, wtMqtt: MQ, wtLader: LAD, wtApps: [{ dp: '0_userdata.0.FullyBrowser.Sonos_App', app: 'com.sonos.acr2' }] });
    M.push(W); ok(await W.start(), 'Start');
    ok(states[Z + 'Tablet_Zone'].val === false, 'Start: niemand vorm Tablet');

    // Betreten über Positionen
    meld({ targets: [{ x: 10, y: 40 }], illuminance_2: 12 }); await warte(10);
    ok(states[Z + 'Tablet_Zone'].val === true && states[Z + 'Quelle'].val === 'Positionen', 'Person 40 cm vorm Tablet → Zone true (Positionen)');
    ok(states[Z + 'Helligkeit'].val === 12 && cmd('screenBrightness', 30).length && cmd('screenOn', true).length && cmd('stopScreensaver', true).length, '12 lx → Helligkeit 30, Bildschirm an, Schoner aus');
    const t0 = cmd('triggerMotion').length; await warte(230); ok(cmd('triggerMotion').length >= t0 + 2, 'alle 10 s Bewegung an Fully');
    // Verlassen über Positionen (vollständige Liste)
    meld({ targets: [{ x: 10, y: 150 }] }); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true, 'gerade weggegangen → noch 2 s true');
    await warte(40); ok(states[Z + 'Tablet_Zone'].val === false, 'nach 2 s → Zone false');
    const t1 = cmd('triggerMotion').length; await warte(150); ok(cmd('triggerMotion').length === t1, 'Wachhalten gestoppt');

    // Sensor-Zone, viele Personen: Positionen unvollständig → Sensor-Zone entscheidet
    meld({ occupancy_3: true, targets: [{ x: 300, y: 300 }, { x: 200, y: 200 }, { x: 100, y: 250 }] }); await warte(10);
    ok(states[Z + 'Tablet_Zone'].val === true && states[Z + 'Quelle'].val === 'Sensor-Zone', 'Sensor-Zone belegt → Zone true');
    await warte(60); ok(states[Z + 'Tablet_Zone'].val === true, '3 Personen im Raum, Sensor-Zone noch belegt → bleibt true');
    meld({ occupancy_3: false }); await warte(10); ok(states[Z + 'Tablet_Zone'].val === false, 'Sensor-Zone frei → false');
    // veraltete Positionen verfallen
    setS(MQ, JSON.stringify({ targets: [{ x: 0, y: 30 }] }), 'x', Date.now() - 10000); await warte(30); ok(states[Z + 'Tablet_Zone'].val === false, 'alte Positionsmeldung (10 s) zählt nicht');

    // Bildschirmschoner → Tiefschlaf
    setS(F + 'Info.isInScreensaver', true); await warte(300); setS(F + 'Info.isInScreensaver', true); await warte(300); setS(F + 'Info.isInScreensaver', true);
    ok(!cmd('forceSleep').length, 'Schoner 1 Min (Fully meldet „true“ alle 30 s neu) → noch kein Tiefschlaf');
    await warte(300); setS(F + 'Info.isInScreensaver', true); await warte(400); ok(cmd('forceSleep', true).length === 1, 'Schoner 2 Min → Tiefschlaf, auch wenn Fully den Wert zwischendurch neu meldet');
    ok(befehle[befehle.length - 1][0] === F + 'Commands.forceSleep', 'nach dem Tiefschlaf kein weiterer Befehl (kein Aufblitzen)');
    setS(F + 'Info.isInScreensaver', false);
    setS(F + 'Info.isInScreensaver', true); await warte(200); setS(F + 'Info.isInScreensaver', false); await warte(1200); ok(cmd('forceSleep').length === 1, 'Schoner vorher beendet → kein Tiefschlaf');

    // Laden
    setS(F + 'Info.batteryLevel', 21); await warte(5); ok(states[LAD].val === false, '21 % → Lader bleibt aus');
    setS(F + 'Info.batteryLevel', 20); await warte(5); ok(states[LAD].val === true, '20 % → Lader an');
    setS(F + 'Info.batteryLevel', 79); await warte(5); ok(states[LAD].val === true, '79 % → bleibt an');
    setS(F + 'Info.batteryLevel', 80); await warte(5); ok(states[LAD].val === false, '80 % → Lader aus');

    // App-Knopf
    befehle.length = 0; setS('0_userdata.0.FullyBrowser.Sonos_App', true); await warte(10);
    ok(cmd('startApplication', 'com.sonos.acr2').length && states['0_userdata.0.FullyBrowser.Sonos_App'].val === false, 'Sonos-Knopf → App startet, Knopf zurückgesetzt');
    await warte(600); ok(cmd('triggerMotion').length >= 1 && !cmd('toForeground').length, 'nach 58 s Bildschirm wecken');
    await warte(620); ok(cmd('toForeground', true).length === 1, 'nach 118 s zurück zum Dashboard');
    await W.stop();

    // frei einstellbarer Kasten: vorn 30–120 cm, links 20, rechts 100
    M = [];
    const K = new Wandtablet(adapter, { wtProbe: false, _wtTakt: 0.01, wtMqtt: MQ, wtYMin: 30, wtYMax: 120, wtXLinks: 20, wtXRechts: 100, wtWachAn: false, wtLadeAn: false });
    M.push(K); await K.start();
    meld({ occupancy_3: false, targets: [{ x: 80, y: 100 }] }); await warte(10); ok(states[Z + 'Tablet_Zone'].val === true, 'Kasten: 100 cm vorn, 80 cm rechts → im Bereich');
    meld({ targets: [{ x: -50, y: 100 }] }); await warte(40); ok(states[Z + 'Tablet_Zone'].val === false, 'Kasten: 50 cm links (erlaubt 20) → außerhalb');
    meld({ targets: [{ x: 0, y: 20 }] }); await warte(40); ok(states[Z + 'Tablet_Zone'].val === false, 'Kasten: 20 cm vorn (ab 30) → außerhalb');
    await K.stop();

    // Probebetrieb
    befehle.length = 0; M = [];
    const P = new Wandtablet(adapter, { _wtTakt: 0.01, wtMqtt: MQ, wtLader: LAD });
    M.push(P); await P.start();
    meld({ targets: [{ x: 0, y: 30 }] }); setS(F + 'Info.batteryLevel', 10); await warte(30);
    ok(states['smarthome-dashboard.0.probe.Wandtablet.Tablet_Zone'].val === true && !befehle.some(b => /fullybrowser|shelly/.test(b[0])) && !befehle.some(b => b[0] === Z + 'Tablet_Zone'),
        'Probebetrieb: Zone nur unter probe.Wandtablet, Tablet und Lader unberührt');
    await P.stop();

    try { const fs = require('fs'), d = process.argv[2] || '/tmp/g3/';
        const n = wandtabletAusScripten({ zone: fs.readFileSync(d + 'FP400_Tablet_Zone.js', 'utf8'), wand: fs.readFileSync(d + 'Wandtablet.js', 'utf8'), apps: fs.readFileSync(d + 'Manuell_Tablet.js', 'utf8') });
        ok(n.wtMqtt && n.wtLader && n.wtApps.length === 2 && n.wtHelligkeit === '5:10; 30:30; 80:70; 120', 'Einstellungen aus den Scripts gelesen');
    } catch (e) { console.log('(Scripts nicht vorhanden – Import-Test übersprungen)'); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
