// Testet die Liste der heutigen Läufe in lib/zirkulation.js (Dashboard, Taster, extern) – Zeiten verkürzt.
const { Zirkulation } = require('../lib/zirkulation');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const REL = 'shelly.0.pumpe.Relay0.Switch', TAS = 'shelly.0.pumpe.Input0.Event';
const setS = (id, val, ack = true) => { const alt = states[id]; states[id] = { val, ack, ts: Date.now(), lc: alt && alt.val === val ? alt.lc : Date.now() }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignObjectAsync(id) { return objs[id] || null; }, async setForeignObjectAsync(id, o) { objs[id] = o; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack); if (id === REL && !ack) setTimeout(() => setS(REL, val, true), 2); },   // Shelly bestätigt
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async setObjectNotExistsAsync() {}, async setStateAsync() {}, async getStateAsync() { return null; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {}, sendTo() {},
};
const L = () => JSON.parse(states['0_userdata.0.Zirkulation.Heute_Liste'].val);
(async () => {
    setS(REL, false);
    const Z = new Zirkulation(adapter, { zirkProbe: false, zirkRelais: REL, zirkTaster: TAS, _zirkTakt: 0.001 }); M = [Z];
    await Z.start(); await warte(30);
    setS('0_userdata.0.Zirkulation.Start', true, false); await warte(60);
    ok(states[REL].val === true && L().length === 1 && L()[0].g === 'Dashboard', 'Dashboard-Start steht in der Liste');
    await warte(700);
    ok(states[REL].val === false && L()[0].m != null, 'nach Laufzeit aus, Minuten eingetragen');
    Z.eigeneEin = 0;
    setS(TAS, 'single_push'); setS(REL, true); await warte(60);
    ok(L().length === 2 && L()[1].g === 'Taster', 'Taster-Lauf steht in der Liste: ' + JSON.stringify(L()[1]));
    ok(states['0_userdata.0.Zirkulation.Heute_Laeufe'].val === 2, 'Läufe heute = 2');
    setS(REL, false); await warte(30); Z.tasterZeit = 0; Z.eigeneEin = 0;
    setS(REL, true); await warte(60);
    ok(L().length === 3 && L()[2].g === 'Extern', 'Einschalten von außen steht als „Extern“ drin');
    setS(REL, false); await warte(30);
    setS('0_userdata.0.Zirkulation.NurAnwesend', true); Z.personen = ['p.anna']; setS('p.anna', false); Z.cache.set('p.anna', { val: false, ack: true });
    await Z.starten('Zeitplan 05:00', 0, true); await warte(30);
    ok(L().length === 4 && L()[3].x === 'niemand zu Hause' && states[REL].val === false, 'übersprungener Lauf steht mit Grund in der Liste');
    await Z.stop(); console.log('ALLE TESTS OK'); process.exit(0);
})().catch(e => fail(e.stack));
