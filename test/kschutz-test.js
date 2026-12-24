// Testet lib/kaminschutz.js – Zeiten stark verkürzt (2 Min → 120 ms, Prüftakt 15 s → 15 ms).
const { Kaminschutz, kschutzAusScript } = require('../lib/kaminschutz');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.parser.0') => { states[id] = { val, ack, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0', config: { _ksTakt: 0.001 },
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const LED = 'parser.0.LED Status', TEMP = 'parser.0.Brennraumtemperatur', KEHR = '0_userdata.0.Kaminofen.Kaminkehrer', REL = 'sonoff.0.SteckdoseDunstabzug.POWER';
const F1 = 'zigbee2mqtt.0.kueche.opened', F2 = '0_userdata.0.Wohnzimmer.Fenster_rechts', SH = 'shelly.0.ble.x.window';
(async () => {
    setS(LED, 'aus'); setS(TEMP, 22); setS(KEHR, false); setS(REL, false); setS(F1, false); setS(F2, false); setS(SH, 0);
    const K = new Kaminschutz(adapter, { kschutzProbe: false, ksOeffner: [F1, F2].join(', '), ksShelly: SH + '=' + F2, _ksTakt: 0.001 });
    M.push(K); await K.start();
    const rel = () => states[REL].val, not = () => states['0_userdata.0.Kaminofen.Notbetrieb'].val;
    // Daten frisch halten (Parser alle 30 s → hier alle 20 ms)
    let tick = setInterval(() => { setS(TEMP, states[TEMP].val); setS(LED, states[LED].val); }, 20);
    await warte(30); ok(rel() === true && not() === '', 'Ofen aus → Dunstabzug frei, Automatik');
    setS(LED, 'brennt'); await warte(30); ok(rel() === false, 'LED an → Dunstabzug gesperrt');
    setS(F1, true); await warte(30); ok(rel() === true, 'Küchenfenster offen → frei');
    setS(F1, false); await warte(30); ok(rel() === false, 'Fenster zu → wieder gesperrt');
    setS(LED, 'aus'); setS(TEMP, 180); await warte(30); ok(rel() === false && logs.some(l => /Brennraum 180 °C/.test(l) || /gesperrt/.test(l)), 'LED aus, aber Brennraum 180 °C → bleibt gesperrt');
    setS(TEMP, 50); await warte(30); ok(rel() === false, 'unter 60, aber über 40 °C → bleibt gesperrt (Haltezone)');
    setS(TEMP, 35); await warte(30); ok(rel() === true, 'unter 40 °C → frei');
    // Shelly-Übersetzung
    setS(SH, 1, true, 'system.adapter.shelly.0'); await warte(30); ok(states[F2].val === true, 'Shelly 1 → Fenster_rechts true');
    setS(SH, 0, true, 'system.adapter.shelly.0'); await warte(30); ok(states[F2].val === false, 'Shelly 0 → false');
    // Notbetrieb von Hand
    setS(KEHR, true, false, 'system.adapter.web.0'); await warte(30); ok(rel() === false && not() === 'hand', 'Kaminkehrer an → gesperrt, Notbetrieb hand');
    setS(F1, true); await warte(30); ok(rel() === true, 'Notbetrieb + Fenster offen → frei');
    setS(F1, false); setS(KEHR, false, false, 'system.adapter.web.0'); await warte(30); ok(rel() === true && not() === '', 'Kaminkehrer aus → Automatik, frei');
    // Ofen offline: keine Messungen mehr
    clearInterval(tick); await warte(200);
    ok(rel() === false && not() === 'offline' && logs.some(l => /meldet sich seit/.test(l)), 'keine Messung > 2 Min → automatischer Notbetrieb, gesperrt');
    setS(TEMP, 22); await warte(30); ok(not() === 'offline', 'eine frische Messung reicht noch nicht');
    setS(TEMP, 22); await warte(30); ok(not() === '' && rel() === true, 'zwei frische Messungen → Automatik, frei');
    await K.stop();
    // Import aus dem Script (falls vorhanden)
    try { const src = require('fs').readFileSync(process.argv[2] || '/tmp/jsb/src/Kaminofenschaltung.js', 'utf8'); const n = kschutzAusScript(src);
        ok(n.ksRelais && n.ksOeffner.split(',').length === 3 && n.ksShelly.split(',').length === 2, 'Einstellungen aus dem Script gelesen'); } catch (e) { console.log('(Script nicht vorhanden – Import-Test übersprungen)'); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
