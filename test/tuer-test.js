// Testet lib/haustuer.js: nachgebildete Tedee-Bridge (lokal), Tedee-Cloud und ioBroker.
// Aufruf: node test/tuer-test.js [Ordner mit den bisherigen Scripts]
const http = require('http'), fs = require('fs'), path = require('path');
const { Haustuer, ausScriptenLesen, sonne } = require('../lib/haustuer');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));

// ---- Bridge ----
let schloss = { id: 77, name: 'Haustür', state: 6, doorState: 3, batteryLevel: 80, isConnected: 1, deviceSettings: { autoPullSpringEnabled: true } };
const aufrufe = [], callbacks = [];
const bridge = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
        aufrufe.push(req.method + ' ' + req.url);
        if (!req.headers.api_token) { res.statusCode = 401; return res.end(); }
        const j = x => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
        if (req.url === '/v1.0/lock') return j([schloss]);
        if (req.url === '/v1.0/bridge') return j({ name: 'Bridge', version: '1', ssid: 'Haus', isConnected: true });
        if (req.url === '/v1.0/callback' && req.method === 'GET') return j(callbacks);
        if (req.url === '/v1.0/callback' && req.method === 'POST') { callbacks.push(Object.assign({ id: callbacks.length + 1 }, JSON.parse(b))); return j({}); }
        if (/^\/v1\.0\/callback\/\d+$/.test(req.url) && req.method === 'DELETE') { callbacks.splice(callbacks.findIndex(c => '/v1.0/callback/' + c.id === req.url), 1); return j({}); }
        if (/\/lock\/77\/pull/.test(req.url)) { schloss = Object.assign({}, schloss, { state: 7 }); return j({}); }
        res.statusCode = 404; res.end();
    });
});
// ---- Cloud ----
let akt = [{ id: 1, event: 32, source: 1, username: 'Anna', date: new Date(Date.now() - 3600e3).toISOString() }];
const cloud = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ result: akt })); });

// ---- ioBroker ----
const states = {}, objs = { 'system.config': { common: {} } }, logs = [], subs = [];   // ohne Standort: Test hängt nicht von der Uhrzeit ab
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let H = [];
const setS = (id, val, ack = true, from = 'system.adapter.test.0') => { const alt = states[id]; const now = Date.now();
    states[id] = { val, ack, ts: now, lc: alt && alt.val === val ? alt.lc : now, from }; if (!objs[id]) objs[id] = { type: 'state' };
    H.forEach(h => { if (h && h.muster.some(p => match(p, id))) h.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: m => logs.push('DEBUG ' + m) },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || (objs[id].type || 'state') === type)) r[id] = objs[id]; return r; },
    async getForeignObjectAsync(id) { return objs[id] || null; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates(p) { subs.push(p); }, unsubscribeForeignStates() {},
};
const NS = 'smarthome-dashboard.0', LT = '0_userdata.0.Tedee', LD = '0_userdata.0.Doorbird';
const LICHT_U = 'shelly.0.unten.Switch', LICHT_A = 'shelly.0.aussen.Switch', BWM = 'zigbee.0.bwm.occupancy', FP = '0_userdata.0.Doorbird.Fingerabdruck_Ben';
const basis = { tedeeIp: '127.0.0.1', _tedeePort: 18080, tedeeToken: 'x', webhookPort: 18098, iobrokerIp: '127.0.0.1', tedeeKey: 'k', _tedeeApi: 'http://127.0.0.1:18081',
    tedeeNamen: 'Benni=Ben', luxDp: 'zigbee.0.lux', nachtDp: '0_userdata.0.Nachtcheck', daemmerungMin: 0,
    doorbirdZutritte: [{ dp: FP, text: 'zuletzt geöffnet mit Fingerabdruck von Ben', nr: 7 }],
    lichter: [{ name: 'Flur unten', licht: LICHT_U, bwm: BWM, nachlaufSek: 1, tuer: true, lux: true }, { name: 'Außenlicht', licht: LICHT_A, bwm: '', nachlaufSek: 1, tuer: true, lux: false }] };
const hook = ev => new Promise(r => { const req = http.request({ host: '127.0.0.1', port: 18098, path: '/tedee-adapter', method: 'POST' }, res => { res.resume(); res.on('end', r); }); req.end(JSON.stringify(ev)); });

bridge.listen(18080, () => cloud.listen(18081, async () => {
    // Ausgangslage wie bei laufenden Scripts
    setS(LICHT_U, false); setS(LICHT_A, false); setS(BWM, false); setS('zigbee.0.lux', 400); setS('0_userdata.0.Nachtcheck', false); setS(FP, false);
    setS(LT + '.77.state', 6); setS(LD + '.Geöffnet_von', 'zuletzt geöffnet per App oder Schlüssel');

    // ===== Probebetrieb =====
    const P = new Haustuer(adapter, Object.assign({ haustuerProbe: true }, basis)); H = [P];
    ok(await P.start(), 'Start im Probebetrieb');
    ok(states[NS + '.probe.Tedee.77.state'].val === 6, 'Schloss-Zustand unter probe.Tedee');
    ok(callbacks.length === 1 && /18098\/tedee-adapter/.test(callbacks[0].url), 'eigener Webhook bei der Bridge angemeldet');
    ok(states[NS + '.probe.Tedee.Aktivitaet.Letzte'].val === 'per App abgesperrt von Anna', 'Cloud-Aktivität gelesen');
    // Nacht: Tür geht per Webhook auf
    setS('0_userdata.0.Nachtcheck', true);
    await hook({ event: 'lock-status-changed', data: { deviceId: 77, state: 7, doorState: 2 } }); await warte(50);
    ok(logs.some(l => /Probe: würde einschalten: Flur unten, Außenlicht/.test(l)), 'Probe meldet, welches Licht es einschalten würde');
    ok(states[LICHT_U].val === false && states[LICHT_A].val === false, 'Probe schaltet nichts');
    ok(states[NS + '.probe.Doorbird.Geöffnet_von'].val === 'zuletzt geöffnet per App oder Schlüssel', 'Öffnen ohne Doorbird gemerkt');
    // Doorbird-Fingerabdruck
    const vorher = aufrufe.filter(a => /pull/.test(a)).length;
    setS(FP, true); await warte(50);
    ok(aufrufe.filter(a => /pull/.test(a)).length === vorher, 'Probe zieht keine Falle');
    ok(logs.some(l => /Probe: zuletzt geöffnet mit Fingerabdruck von Ben → würde die Falle ziehen/.test(l)), 'Probe meldet Falle ziehen');
    ok(JSON.parse(states[NS + '.probe.Doorbird.Verlauf'].val)[0].txt === 'mit Fingerabdruck von Ben', 'Doorbird-Verlauf');
    ok(states[LD + '.Geöffnet_von'].val === 'zuletzt geöffnet per App oder Schlüssel', 'Script-Datenpunkte unberührt');
    await P.stop();
    ok(callbacks.length === 0, 'Webhook beim Stoppen abgemeldet');

    // ===== Echtbetrieb =====
    schloss = Object.assign({}, schloss, { state: 6 }); setS(LT + '.77.state', 6); setS(FP, false); setS('0_userdata.0.Nachtcheck', false);
    const L = new Haustuer(adapter, Object.assign({ haustuerProbe: false }, basis)); H = [L];
    ok(await L.start(), 'Start im Echtbetrieb');
    // hell: Tür auf → kein Licht
    await hook({ event: 'lock-status-changed', data: { deviceId: 77, state: 2 } }); await warte(50);
    ok(states[LICHT_U].val === false, 'hell: Tür auf, Licht bleibt aus');
    ok(states[LT + '.77.state'].val === 2, 'Echtbetrieb schreibt nach ' + LT);
    await hook({ event: 'lock-status-changed', data: { deviceId: 77, state: 6 } }); await warte(11000);
    // dunkel über Lux (innen), außen nur Nachtcheck/Dämmerung
    setS('zigbee.0.lux', 20);
    await hook({ event: 'lock-status-changed', data: { deviceId: 77, state: 7 } }); await warte(50);
    ok(states[LICHT_U].val === true && states[LICHT_U].ack === false, 'dunkel (20 lx): Flur unten an');
    ok(states[LICHT_A].val === false, 'Außenlicht achtet nicht auf Lux – bleibt aus');
    setS(LICHT_U, true, true, 'system.adapter.shelly.0'); await warte(10);   // Shelly bestätigt
    ok(!L.licht['Flur unten'].manuell, 'eigenes Einschalten zählt nicht als „von Hand“');
    // Bewegung: an → aus → Nachlauf
    setS(BWM, true); setS(BWM, false); await warte(1300);
    ok(states[LICHT_U].val === false, 'nach Nachlauf wieder aus');
    setS(LICHT_U, false, true, 'system.adapter.shelly.0');
    // von Hand einschalten → Bewegung schaltet nicht aus
    await warte(1600);
    setS(LICHT_U, true, true, 'system.adapter.shelly.0');
    ok(L.licht['Flur unten'].manuell, 'von Hand eingeschaltet erkannt');
    setS(BWM, true); setS(BWM, false); await warte(1300);
    ok(states[LICHT_U].val === true, 'von Hand an: Nachlauf schaltet nicht aus');
    // Nacht: Außenlicht an und nach 1 s aus
    setS('0_userdata.0.Nachtcheck', true);
    await hook({ event: 'lock-status-changed', data: { deviceId: 77, state: 6 } }); await warte(10500);
    await hook({ event: 'lock-status-changed', data: { deviceId: 77, state: 8 } }); await warte(50);
    ok(states[LICHT_A].val === true, 'Nacht: Außenlicht an');
    setS(LICHT_A, true, true, 'system.adapter.shelly.0');
    await warte(1200);
    ok(states[LICHT_A].val === false, 'Außenlicht nach Nachlauf aus');
    // Doorbird im Echtbetrieb → Falle ziehen, Datenpunkt zurücksetzen
    setS(FP, true, true, 'system.adapter.doorbird.0'); await warte(100);
    ok(aufrufe.some(a => a === 'POST /v1.0/lock/77/pull'), 'Doorbird: Falle gezogen');
    ok(states[LD + '.Geöffnet_von'].val === 'zuletzt geöffnet mit Fingerabdruck von Ben', 'Doorbird: „zuletzt geöffnet“');
    await warte(3100);
    ok(states[FP].val === false, 'Fingerabdruck-Datenpunkt nach 3 s zurückgesetzt');
    // Knopf im Dashboard
    setS(LT + '.77.remote.lock', true, false, 'system.adapter.web.0'); await warte(100);
    ok(aufrufe.includes('POST /v1.0/lock/77/lock'), 'Knopf „Absperren“');
    // Auto-Unlock in der Cloud (Ereignis 87 von Benni) → Name umbenannt
    akt = [{ id: 9, event: 87, source: 1, username: 'Benni', date: new Date(Date.now() + 1000).toISOString() }, ...akt];
    await L.aktivitaet();
    ok(states[LT + '.Aktivitaet.Letzte'].val === 'Türfalle automatisch gezogen (Auto-Unlock) von Ben', 'Auto-Unlock von Ben (umbenannt)');
    ok(/Auto-Unlock\) von Ben$/.test(states[LD + '.Geöffnet_von'].val), '„zuletzt geöffnet“ aus der Cloud: ' + states[LD + '.Geöffnet_von'].val);
    await L.stop();

    // Sonnenzeiten plausibel (Nürnberg, 23.12.)
    const s = sonne(new Date(2026, 11, 23), 49.45, 11.08);
    ok(s && s.auf.getUTCHours() === 7 && s.unter.getUTCHours() === 15, 'Sonne 23.12.: auf ' + s.auf.toISOString().slice(11, 16) + ' UTC, unter ' + s.unter.toISOString().slice(11, 16) + ' UTC');

    // Einstellungen aus den Scripts
    const dir = process.argv[2];
    if (dir) {
        for (const f of ['Tedee_Direkt', 'Tedee_Aktivitaet', 'Status_Tueroeffner', 'Lichtschaltung_Gang_Vorhaus', 'Tueroeffnung_Licht_draussen'])
            objs['script.js.' + f] = { type: 'script', common: { name: f, enabled: true, source: fs.readFileSync(path.join(dir, f + '.js'), 'utf8') } };
        const r = await ausScriptenLesen(adapter);
        console.log(JSON.stringify(r.native, null, 1));
        ok(r.scripts.length === 5 && r.native.doorbirdZutritte.length === 7 && r.native.lichter.length === 3, 'aus Scripts: 5 Scripts, 7 Zutritte, 3 Lichter');
        ok(r.native.tedeeDeviceId > 0 && r.native.luxGrenze === 150 && !!r.native.tedeeNamen, 'aus Scripts: Schloss, Lux-Grenze, Namen');
        ok(!r.native.tedeeToken && !r.native.tedeeKey && r.ohne.length === 2, 'Platzhalter-Token/-Schlüssel nicht übernommen');
    }
    console.log('\n' + logs.join('\n'));
    process.exit(0);
}));
