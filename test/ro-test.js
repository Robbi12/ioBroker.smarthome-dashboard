// Testet lib/rollos.js – Zeiten verkürzt (Takt 0.01: 0,6 s → 6 ms, 6 s → 60 ms, 15 s → 150 ms)
const { Rollos, rollosAusScripten } = require('../lib/rollos');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], befehle = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.x.0') => { states[id] = { val, ack, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { befehle.push([id, val]); setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const R = i => 'shelly.0.r' + i + '.Cover0.Position', K = '0_userdata.0.Rollo.Alle_Schliessen', TUER = 'shelly.1.ble.tuer.window';
const AT = 'zigbee.aussentaster', AC = 'shelly.0.bad.Cover0', ZT = 'zigbee.badtaster', ZC = 'zigbee.badrollo', MC = 'shelly.0.markise.Cover0', MT = 'zigbee.markisentaster', MF = 'shelly.0.ble.fenster.window';
const hat = (id, v) => befehle.some(b => b[0] === id && (v === undefined || b[1] === v));
(async () => {
    [1, 2, 3].forEach(i => setS(R(i), 100)); setS(K, false); setS(TUER, 1);
    setS(AT + '.on', false); setS(AT + '.off', false); setS(AT + '.action', ''); ['Status', 'Open', 'Close', 'Stop'].forEach(x => setS(AC + '.' + x, x === 'Status' ? 'stopped' : false));
    setS(ZT + '.open', false); setS(ZT + '.close', false); setS(ZC + '.position', 50); setS(ZC + '.state', '');
    ['Open', 'Close', 'Stop'].forEach(x => setS(MC + '.' + x, false)); setS(MC + '.Position', 100); setS(MT + '.action', ''); setS(MF, 0);
    const RO = new Rollos(adapter, { roProbe: false, _roTakt: 0.01, roKnopf: K, roTuer: TUER,
        roRollos: [{ name: 'Küche', id: R(1), zu: 42 }, { name: 'Terrasse', id: R(2), zu: 58, terrasse: true }, { name: 'Bad', id: R(3), zu: 18 }],
        roAussenTaster: AT, roAussenCover: AC, roAussenWert: '0_userdata.0.Bad.Wert', roZbTaster: ZT, roZbCover: ZC, roMarkiseCover: MC, roMarkiseTaster: MT, roMarkiseFenster: MF });
    M.push(RO); ok(await RO.start(), 'Start');
    await warte(20); ok(states[K].val === false, 'Start: alle offen → Knopf false');

    // Alle schließen, Terrassentür offen
    setS(K, true, false, 'system.adapter.web.0'); await warte(30);
    ok(states[R(1)].val === 42 && states[R(3)].val === 18 && states[R(2)].val === 100 && logs.some(l => /Aussperrschutz: Terrasse/.test(l)), 'Alle schließen: Küche 42, Bad 18, Terrasse bleibt offen (Tür offen)');
    setS(R(1), 42, true, 'system.adapter.shelly.0'); await warte(80); ok(states[K].val === true, 'Rückmeldung nach 6 s Ruhe: Knopf true');
    // Tür zu → nochmal schließen: Terrasse fährt, die anderen stehen schon (keine doppelte Fahrt)
    setS(TUER, 0); befehle.length = 0; setS(K, true, false, 'system.adapter.web.0'); await warte(30);
    ok(hat(R(2), 58) && !hat(R(1)) && !hat(R(3)), 'Tür zu: nur Terrasse fährt, die anderen stehen schon auf dem Ziel');
    // Tür geht in den 0,6 s vor der Fahrt auf → gestoppt
    setS(R(2), 100); befehle.length = 0; setS(K, true, false, 'system.adapter.web.0'); setS(TUER, 1); await warte(30);
    ok(!hat(R(2)) && logs.some(l => /im letzten Moment/.test(l)), 'Tür geht kurz vor der Fahrt auf → Terrasse bleibt');
    // Alle öffnen
    setS(K, false, false, 'system.adapter.web.0'); await warte(30); ok(states[R(1)].val === 100 && states[R(3)].val === 100, 'Alle öffnen → 100');
    [1, 2, 3].forEach(i => setS(R(i), 100, true, 'system.adapter.shelly.0')); await warte(80); ok(states[K].val === false, 'alle offen → Knopf false');
    setS(R(3), 60, true, 'system.adapter.shelly.0'); await warte(80); ok(states[K].val === true, 'Rollo von Hand halb zu → Knopf true');

    // Außenrollo-Taster
    befehle.length = 0; setS(AT + '.on', true); setS(AT + '.action', 'on'); await warte(10);
    ok(befehle.filter(b => b[0] === AC + '.Open').length === 1 && hat('0_userdata.0.Bad.Wert', 1002), 'Taster oben → Außenrollo hoch (on + action zählen einmal)');
    setS(AT + '.on', false); setS(AC + '.Status', 'opening'); await warte(900); befehle.length = 0;
    setS(AT + '.action', 'off'); await warte(10); ok(hat(AC + '.Stop', true) && !hat(AC + '.Close'), 'während der Fahrt → Stopp');
    setS(AC + '.Status', 'stopped'); await warte(900); befehle.length = 0; setS(AT + '.action', 'brightness_move_down'); await warte(10); ok(hat(AC + '.Close', true), 'lang unten → runter');

    // Zigbee-Rollo
    befehle.length = 0; setS(ZT + '.open', true); await warte(5); ok(hat(ZC + '.position', 90), 'Zigbee-Taster auf → Position 90');
    setS(ZT + '.open', false); setS(ZT + '.close', true); await warte(5); ok(hat(ZC + '.state', 'STOP'), 'während der Fahrt → STOP');
    setS(ZT + '.close', false); setS(ZT + '.close', true); await warte(5); ok(hat(ZC + '.position', 30), 'danach zu → Position 30');
    await warte(170); befehle.length = 0; setS(ZT + '.close', false); setS(ZT + '.close', true); await warte(5); ok(hat(ZC + '.position', 30) && !hat(ZC + '.state'), 'nach 15 s gilt es als gestoppt → fährt wieder');

    // Markise
    ok(states['0_userdata.0.Markise.Volant'].val === true, 'Fenster zu → Volant true');
    befehle.length = 0; setS(MT + '.action', 'on_right'); await warte(5); ok(hat(MC + '.Close', true), 'rechts → Markise runter');
    setS(MT + '.action', 'off_right'); await warte(5); ok(hat(MC + '.Stop', true), 'nochmal drücken → Stopp');
    setS(MC + '.Position', 0); befehle.length = 0; setS(MT + '.action', 'on_right'); await warte(5); ok(!hat(MC + '.Close'), 'schon ganz runter → fährt nicht');
    setS(MF, 1); await warte(5); ok(states['0_userdata.0.Markise.Volant'].val === false, 'Fenster offen → Volant false');
    setS(MT + '.action', 'on_left'); await warte(5); ok(!hat(MC + '.Open') && logs.some(l => /Volant gesperrt/.test(l)), 'Fenster offen → Markise gesperrt');
    setS(MF, 0); setS(MT + '.action', 'brightness_move_up_left'); await warte(5); ok(hat(MC + '.Open', true), 'Fenster zu, lang links → hoch');
    setS(MT + '.action', 'brightness_stop_left'); await warte(5); ok(hat(MC + '.Stop', true), 'loslassen → Stopp');
    await RO.stop();

    // Probebetrieb
    befehle.length = 0; M = [];
    const P = new Rollos(adapter, { _roTakt: 0.01, roKnopf: K, roRollos: [{ id: R(1), zu: 42 }], roMarkiseCover: MC, roMarkiseTaster: MT });
    M.push(P); await P.start();
    setS(K, true, false, 'system.adapter.web.0'); setS(MT + '.action', 'on_right'); await warte(40);
    ok(!befehle.some(b => /shelly|zigbee/.test(b[0]) || b[0] === K) && logs.some(l => /Probe: würde Küche|Probe: würde Rollo 1/.test(l)), 'Probebetrieb: fährt nichts, Rückmeldung nur unter probe.Rollos');
    await P.stop();

    try { const fs = require('fs'), d = process.argv[2] || '/tmp/g4/';
        const n = rollosAusScripten({ alle: fs.readFileSync(d + 'Rolloschaltung.js', 'utf8'), bad: fs.readFileSync(d + 'Bad_Rolloschaltung.js', 'utf8'), markise: fs.readFileSync(d + 'Markise.js', 'utf8') });
        const dash = JSON.stringify({ devices: { a: { name: 'Rollo Küche', states: { level: { state: n.roRollos[0].id } } } } });
        ok(rollosAusScripten({ alle: fs.readFileSync(d + 'Rolloschaltung.js', 'utf8') }, dash).roRollos[0].name === 'Rollo Küche', 'Namen der Rollos aus der Dashboard-Konfiguration');
        ok(n.roRollos.length === 5 && n.roRollos.filter(r => r.terrasse).length === 1 && n.roZbAuf === 90 && n.roZbZu === 30 && n.roMarkiseCover && n.roMarkiseTaster && !/\.$/.test(n.roMarkiseTaster), 'Einstellungen aus den Scripts gelesen');
    } catch (e) { console.log('(Scripts nicht vorhanden – Import-Test übersprungen)'); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
