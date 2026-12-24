// Testet lib/ganglicht.js mit nachgebildetem Shelly-Dimmer – Zeiten stark verkürzt (Takt 0.01).
const { Ganglicht, ganglichtAusScript } = require('../lib/ganglicht');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [], shellyTot = false;
const setS = (id, val, ack = true, from = 'system.adapter.x.0') => { states[id] = { val, ack, ts: Date.now(), lc: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const SH = 'shelly.1.dimmer#1', PR = 'zigbee2mqtt.0.fp2.presence', NA = '0_userdata.0.Nachtcheck', JA = '0_userdata.0.Gang.Schalter_von_Jarvis', AU = '0_userdata.0.Gang.Automatik';
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) {
        setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0');
        if (!ack && id.startsWith(SH) && !shellyTot) setTimeout(() => setS(id, val, true, 'system.adapter.shelly.1'), 2);   // Shelly bestätigt
    },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
(async () => {
    setS(PR, false); setS(NA, false); setS(JA, false); setS(SH + '.Light0.Switch', false); setS(SH + '.Light0.Brightness', 50); setS(SH + '.Input0.Status', false);
    const G = new Ganglicht(adapter, { glProbe: false, glPraesenz: PR, glNacht: NA, glJarvis: JA, glShelly: SH, glHandRueckMin: 3, _glTakt: 0.01 });
    M.push(G); ok(await G.start(), 'Start');
    const licht = () => states[SH + '.Light0.Switch'].val, hell = () => states[SH + '.Light0.Brightness'].val, auto = () => states[AU].val;
    setS(PR, true); await warte(40); ok(licht() === false, 'tagsüber: Präsenz schaltet nicht');
    setS(PR, false); await warte(10); setS(NA, true); await warte(10);
    setS(PR, true, true, 'system.adapter.zigbee2mqtt.0'); await warte(40); ok(licht() === true && hell() === 8 && states[JA].val === true, 'nachts: Präsenz → EIN mit 8 %, Jarvis synchron');
    setS(PR, false); await warte(120); ok(licht() === false, 'keine Präsenz → nach Nachlauf AUS');
    // Dashboard EIN → Handbetrieb
    setS(JA, true, false, 'system.adapter.web.0'); await warte(40); ok(licht() === true && hell() === 50 && auto() === false, 'Dashboard EIN → 50 %, Handbetrieb');
    setS(PR, true); await warte(10); setS(PR, false); await warte(150); ok(licht() === true, 'Handbetrieb: Präsenz-Ende schaltet nicht aus');
    // Licht über die App aus → Automatik wieder an
    setS(SH + '.Light0.Switch', false, true, 'system.adapter.shelly.1'); await warte(30); ok(auto() === true && logs.some(l => /Licht wurde ausgeschaltet/.test(l)), 'Licht per App aus → Automatik wieder an');
    // Handbetrieb vergessen
    setS(JA, true, false, 'system.adapter.web.0'); await warte(40); ok(auto() === false, 'wieder Handbetrieb');
    setS(PR, false); await warte(2200);   // 3 Min × 0.01 = 1,8 s
    ok(auto() === true && licht() === false && logs.some(l => /Min niemand im Gang/.test(l)), 'vergessener Handbetrieb endet nach der eingestellten Zeit ohne Präsenz');
    // Nacht beginnt, während jemand da ist
    setS(NA, false); await warte(10); setS(PR, true); await warte(30); ok(licht() === false, 'Präsenz am Tag');
    setS(NA, true); await warte(40); ok(licht() === true, 'Nacht beginnt bei Präsenz → EIN');
    setS(PR, false); await warte(150);
    // Wandschalter EIN (Shelly schaltet selbst) → Handbetrieb
    setS(SH + '.Light0.Switch', true, true, 'system.adapter.shelly.1'); setS(SH + '.Input0.Status', true, true, 'system.adapter.shelly.1'); await warte(40);
    ok(auto() === false && hell() === 50, 'Wandschalter EIN → Handbetrieb, 50 %');
    setS(SH + '.Light0.Switch', false, true, 'system.adapter.shelly.1'); setS(SH + '.Input0.Status', false, true, 'system.adapter.shelly.1'); await warte(40);
    ok(auto() === true, 'Wandschalter AUS → Automatik');
    // Shelly reagiert nicht
    shellyTot = true; setS(PR, true); await warte(150); ok(logs.some(l => /Shelly reagiert nicht/.test(l)), 'Shelly reagiert nicht → Warnung nach Wiederholungen');
    await G.stop();
    try { const n = ganglichtAusScript(require('fs').readFileSync(process.argv[2] || '/tmp/jsb/src/Lichtschaltung_Gang_1__OG.js', 'utf8'));
        ok(n.glPraesenz && n.glShelly && n.glNachtProzent === 8 && n.glNachlaufSek === 5, 'Einstellungen aus dem Script gelesen'); } catch (e) { console.log('(Script nicht vorhanden – Import-Test übersprungen)'); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
