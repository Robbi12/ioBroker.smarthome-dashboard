// Testet lib/waechter.js – Zeiten verkürzt (Takt 0.001: 60 s → 60 ms, 1 Std → 3,6 s)
const { Waechter, waechterAusScript } = require('../lib/waechter');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], gesendet = [], ext = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [], heilt = true;
const setS = (id, val, from = 'system.adapter.x.0') => { states[id] = { val, ack: true, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectAsync(id) { return id === 'system.adapter.homekit-controller.0' || id === 'system.adapter.evcc.0' ? { common: { enabled: true } } : null; },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val) { setS(id, val, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async extendForeignObjectAsync(id, o) { ext.push([id, o.common.enabled]); if (o.common.enabled && heilt) setTimeout(() => setS('homekit-controller.0.info.connection', true), 5); },
    sendTo(inst, cmd, msg) { gesendet.push([inst, msg.message || msg.text, msg.priority]); },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const H = 'homekit-controller.0', SA = 'system.adapter.' + H;
(async () => {
    setS(SA + '.alive', true); setS(H + '.info.connection', true); setS('system.adapter.evcc.0.alive', true); setS('evcc.0.info.connection', true);
    const W = new Waechter(adapter, { awProbe: false, _awTakt: 0.001, awInstanzen: [{ instanz: H, wartenSek: 60 }, { instanz: 'evcc.0', wartenSek: 60, neustart: false }] });
    M.push(W); ok(await W.start(), 'Start');
    setS(H + '.info.connection', false); await warte(20); setS(H + '.info.connection', true); await warte(80);
    ok(!ext.length && !gesendet.length, 'kurz gelb → kein Neustart');
    setS(H + '.info.connection', false); await warte(30); ok(/gelb/.test(states['smarthome-dashboard.0.waechter.Probleme'].val), 'Übersicht zeigt gestörte Instanz');
    await warte(80); ok(ext.length === 2 && ext[0][1] === false && ext[1][1] === true && gesendet.some(g => /wird jetzt neu gestartet/.test(g[1])), 'länger als 60 s gelb → Neustart (aus, nach 3 s an) + Pushover');
    ok(gesendet.some(g => /wieder grün/.test(g[1]) && g[2] === -1) && states['smarthome-dashboard.0.waechter.Anzahl'].val === 0, 'wieder grün → leise Entwarnung');
    // Neustart-Schleife
    heilt = false; ext.length = 0; gesendet.length = 0; setS(H + '.info.connection', false); await warte(400);
    ok(ext.filter(e => e[1] === false).length === 2 && gesendet.some(g => /nicht mehr neu/.test(g[1])), 'heilt nicht → höchstens 3 Neustarts pro Stunde, dann nur noch Meldung');
    // nur melden
    ext.length = 0; setS('system.adapter.evcc.0.alive', false); await warte(100);
    ok(!ext.some(e => /evcc/.test(e[0])) && gesendet.some(g => /evcc\.0 ist seit 60 s rot/.test(g[1])), 'evcc rot, „nur melden“ → Nachricht, kein Neustart');
    await W.stop();
    // Probebetrieb
    ext.length = 0; gesendet.length = 0; M = []; setS(H + '.info.connection', true);
    const P = new Waechter(adapter, { _awTakt: 0.001, awInstanzen: [{ instanz: H, wartenSek: 60 }] }); M.push(P); await P.start();
    setS(H + '.info.connection', false); await warte(100); ok(!ext.length && !gesendet.length && logs.some(l => /Probe: würde melden/.test(l)), 'Probebetrieb: kein Neustart, keine Nachricht');
    await P.stop();
    try { const n = waechterAusScript(require('fs').readFileSync(process.argv[2] || '/tmp/g5/homekitcontroler_restart.js', 'utf8'));
        ok(n.awInstanzen[0].instanz === H && n.awInstanzen[0].wartenSek === 60 && n.awPushover === 'pushover.0', 'Einstellungen aus dem Script gelesen'); } catch (e) { console.log('(Script nicht vorhanden – Import-Test übersprungen)'); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
