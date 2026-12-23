// Testet lib/warmwasser.js und lib/zirkulation.js (Zeiten stark verkürzt).
// Aufruf: node test/ww-test.js [Ordner mit den bisherigen Scripts]
const fs = require('fs'), path = require('path');
const { Basis } = require('../lib/basis');
const { Warmwasser, warmwasserAusScript } = require('../lib/warmwasser');
const { Zirkulation, zirkulationAusScript } = require('../lib/zirkulation');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));

// Minutentakt abfangen, damit der Test den Zeitplan „von Hand“ auslösen kann
const takte = [];
Basis.prototype.minutenTakt = function (fn) { takte.push({ m: this, fn }); };
const tick = (m, d) => takte.filter(t => t.m === m).forEach(t => t.fn(d.getHours(), d.getMinutes(), d.getDay(), d));

const states = {}, objs = {}, logs = [], mqtt = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.test.0') => { const alt = states[id]; states[id] = { val, ack, ts: Date.now(), lc: alt && alt.val === val ? alt.lc : Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || (objs[id].type || 'state') === type)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
    sendTo(inst, cmd, msg) { mqtt.push(msg.topic + '=' + msg.message); const k = /vito\/(\w+)\/set/.exec(msg.topic); if (k && k[1] === 'ww_soll') setTimeout(() => setS('mqtt.1.vito.ww_soll', Number(msg.message)), 5); },
};
const W = '0_userdata.0.Warmwasser', V = 'mqtt.1.vito', REL = 'shelly.0.zirk.Relay0.Switch', Z = '0_userdata.0.Zirkulation';
const soll = () => mqtt.filter(x => /ww_soll/.test(x)).map(x => x.split('=')[1]);
const zeiten = () => mqtt.filter(x => /ww_zeit_/.test(x));
const T = 0.001;   // 1 Min = 60 ms
const cfg = { _wwTakt: T, _wwPruefSek: 0.01, wwZirkulation: REL };

(async () => {
    setS(W + '.Warmwasseraufheizen', false); setS(W + '.Legionellen', false); setS(W + '.LegionellenAuto', true); setS(W + '.Warmwasser_Urlaub', false);
    setS(W + '.BoostAktiv', false); setS(W + '.BoostModus', 'boost');
    setS(V + '.ww_soll', 46); setS(V + '.ww_speicherladepumpe', 'off'); setS(V + '.ww_temperatur', 45); setS(V + '.LWT', 'online');
    setS(REL, false);

    // ===== Probebetrieb =====
    const P = new Warmwasser(adapter, Object.assign({ wwProbe: true }, cfg)); M = [P];
    await P.start(); await warte(20);
    setS(W + '.Warmwasseraufheizen', true, false, 'system.adapter.web.0'); await warte(20);
    ok(logs.some(l => /Probe: würde das Warmwasser-Soll auf 49 °C/.test(l)), 'Probe: Boost würde Soll 49 °C setzen');
    ok(states['smarthome-dashboard.0.probe.Warmwasser.BoostAktiv'].val === true && states[W + '.BoostAktiv'].val === false, 'Probe: eigener Merker, Script-Merker unberührt');
    setS(V + '.ww_speicherladepumpe', 'on'); await warte(10); setS(V + '.ww_speicherladepumpe', 'off'); await warte(150);
    ok(logs.some(l => /Probe: würde das Warmwasser-Soll auf 46 °C/.test(l)) && logs.some(l => /Probe: würde das Warmwasser-Zeitprogramm auf 08:00-08:30|16:00-16:30/.test(l)), 'Probe: nach Pumpe aus würde Soll 46 + Saison-Zeitprogramm');
    ok(mqtt.length === 0 && states[W + '.Warmwasseraufheizen'].val === true, 'Probe: nichts an die Therme gesendet, Knopf nicht zurückgesetzt');
    await P.stop(); setS(W + '.Warmwasseraufheizen', false);

    // ===== Echtbetrieb + Zirkulation =====
    setS(Z + '.Zeiten', '17:00,05:00 ; 11:00'); setS(Z + '.Laufzeit_Min', 10); setS(Z + '.Sperre_Min', 30); setS(Z + '.Automatik', true); setS(Z + '.NurAnwesend', true); setS(Z + '.Heimkommen', true);
    setS('0_userdata.0.Anwesenheit.Anna', true);
    const ZK = new Zirkulation(adapter, { zirkProbe: false, zirkRelais: REL, zirkPersonen: '0_userdata.0.Anwesenheit.Anna', _zirkTakt: T });
    const L = new Warmwasser(adapter, Object.assign({ wwProbe: false }, cfg)); M = [ZK, L];
    await ZK.start(); await L.start(); L.zirkModul = ZK; await warte(20);
    ok(states[Z + '.Zeiten'].val === '05:00, 11:00, 17:00', 'Zirkulation: Zeiten aufgeräumt');
    mqtt.length = 0;
    setS(W + '.Warmwasseraufheizen', true, false, 'system.adapter.web.0'); await warte(30);
    ok(soll()[0] === '49' && zeiten().length === 7 && zeiten().every(x => /=00:00-24:00$/.test(x)), 'Boost: Soll 49 + Zeitprogramm 00:00-24:00 an allen 7 Tagen');
    ok(states[W + '.WarmwassertemperaturSollwert'].val === 46, 'Boost: bisheriges Soll 46 gesichert');
    setS(V + '.ww_speicherladepumpe', 'on'); await warte(10);
    ok(states[W + '.Warmwasseraufheizen'].val === false, 'Pumpe läuft → Knopf zurückgesetzt');
    // Pumpe taktet kurz → kein Ende
    setS(V + '.ww_speicherladepumpe', 'off'); await warte(20); setS(V + '.ww_speicherladepumpe', 'on'); await warte(60);
    ok(states[W + '.BoostAktiv'].val === true, 'kurzes Takten beendet den Boost nicht');
    mqtt.length = 0; setS(V + '.ww_speicherladepumpe', 'off'); await warte(120);
    ok(states[W + '.BoostAktiv'].val === false && soll()[0] === '46' && zeiten().length === 7 && !/00:00-24:00/.test(zeiten()[0]), 'Pumpe 60 s aus → Soll 46 + Saison-Zeitprogramm');
    // Greifer: Pumpe läuft nicht an
    mqtt.length = 0; setS(W + '.Warmwasseraufheizen', true, false, 'system.adapter.web.0'); await warte(400);
    ok(states[W + '.BoostAktiv'].val === false && logs.some(l => /Greifer: Ladepumpe nach 5 Min nicht angelaufen/.test(l)), 'Greifer bricht ab, wenn die Pumpe nicht anläuft');
    // Legionellen → erfolgreich → Zirkulation über das Modul
    mqtt.length = 0; setS(W + '.Legionellen', true, false, 'system.adapter.web.0'); await warte(30);
    ok(soll()[0] === '60' && states[W + '.LegionellenAktiv'].val === true && states[W + '.Legionellen'].val === false, 'Legionellen: Soll 60, Knopf zurück');
    setS(V + '.ww_speicherladepumpe', 'on'); await warte(10); setS(V + '.ww_temperatur', 59); setS(V + '.ww_speicherladepumpe', 'off'); await warte(150);
    ok(states[W + '.LegionellenLetzte'].val > 0 && states[REL].val === true && states[Z + '.Grund'].val === 'Legionellenschutz', 'Legionellen erfolgreich → Zirkulation läuft (Grund Legionellenschutz)');
    setS(REL, true, true, 'system.adapter.shelly.0'); await warte(10);
    await warte(1300);
    ok(states[REL].val === false, 'Zirkulation nach 20 Min (verkürzt) wieder aus');
    setS(REL, false, true, 'system.adapter.shelly.0'); await warte(10);
    // Urlaub
    mqtt.length = 0; setS(W + '.Warmwasser_Urlaub', true, false, 'system.adapter.web.0'); await warte(20);
    ok(soll()[0] === '10', 'Urlaub an → Soll 10');
    mqtt.length = 0; setS(W + '.Warmwasser_Urlaub', false, false, 'system.adapter.web.0'); await warte(60);
    ok(soll()[0] === '46', 'Urlaub aus → Soll zurück 46');
    await warte(30 * 1000 * T + 50);
    ok(soll().includes('60'), 'nach Urlaubsende: Legionellenschutz');
    await L.stop();
    // Zeitplan Zirkulation 11:00 (anwesend, Sperre vorbei)
    states[Z + '.Letzter'].val = 0; setS(REL, false, true, 'system.adapter.shelly.0');
    const d = new Date(); d.setHours(11, 0, 0, 0); tick(ZK, d); await warte(20);
    ok(states[REL].val === true && states[Z + '.Grund'].val === 'Zeitplan 11:00', 'Zirkulation: Zeitplan 11:00 startet');
    setS(REL, true, true, 'system.adapter.shelly.0'); await warte(10);
    setS('0_userdata.0.Anwesenheit.Anna', false); d.setHours(17, 0); states[Z + '.Letzter'].val = 0; tick(ZK, d); await warte(10);
    ok(logs.some(l => /Zeitplan 17:00 übersprungen \(niemand zu Hause\)/.test(l)), 'Zirkulation: niemand zu Hause → übersprungen');
    await ZK.stop();

    const dir = process.argv[2];
    if (dir) {
        const w = warmwasserAusScript(fs.readFileSync(path.join(dir, 'Warmwasser_Boost.js'), 'utf8'));
        ok(w.wwPrefix === '0_userdata.0.Warmwasser' && w.wwLeg === 60 && w.wwLegVorlaufWinter === 300 && w.wwLegTagSommer === 0 && w.wwZpWinter === '08:00-08:30' && w.wwWinterMonate === '1, 2, 10, 11, 12', 'aus Script Warmwasser');
        const z = zirkulationAusScript(fs.readFileSync(path.join(dir, 'Zirkulation_Smart.js'), 'utf8'));
        ok(/Relay0\.Switch$/.test(z.zirkRelais) && /Input0/.test(z.zirkTaster) && z.zirkPersonen.split(',').length === 3, 'aus Script Zirkulation');
    }
    console.log('\n' + logs.join('\n'));
    process.exit(0);
})();
