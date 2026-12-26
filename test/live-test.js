// Testet das Doorbird-Livebild in lib/eingang.js mit einer nachgebauten Doorbird
const http = require('http');
const { Eingang } = require('../lib/eingang');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], befehle = [], anfragen = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, from = 'system.adapter.x.0') => { states[id] = { val, ack: true, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectAsync(id) { return id === 'system.adapter.doorbird.0' ? { native: { birdip: '127.0.0.1' } } : null; },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val) { befehle.push([id, val]); setS(id, val, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async readFileAsync(inst, f) { return { file: Buffer.from('BILD-' + f) }; },
    sendTo() {}, subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const holen = (pfad, methode = 'GET') => new Promise((ok2, f2) => { const r = http.request({ host: '127.0.0.1', port: 18097, path: pfad, method: methode }, d => { let b = ''; d.on('data', c => b += c); d.on('end', () => ok2({ code: d.statusCode, typ: d.headers['content-type'], b, cors: d.headers['access-control-allow-origin'] })); }); r.on('error', f2); r.end(); });
(async () => {
    // nachgebaute Doorbird auf Port 80 geht im Test nicht → Port über dbIp „127.0.0.1“ und umgebogenen Port
    const bird = http.createServer((req, res) => {
        anfragen.push([req.url, req.headers.authorization]);
        if (req.headers.authorization !== 'Basic ' + Buffer.from('dbuser:geheim').toString('base64')) { res.writeHead(401); return res.end(); }
        if (req.url === '/bha-api/video.cgi') { res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=--x' }); res.end('--x\r\nBILD'); return; }
        if (req.url === '/bha-api/audio-receive.cgi') { res.writeHead(200, { 'Content-Type': 'audio/basic' }); res.end(Buffer.from([0xff, 0x7f])); return; }
        res.writeHead(200); res.end('ok');
    });
    await new Promise(r => bird.listen(18080, r));
    const F = 'fullybrowser.0.Tablet_Panel.Commands.';
    setS('doorbird.0.Doorbell.1.trigger', false); setS('doorbird.0.Motion.trigger', false); setS('0_userdata.0.FP400.Tablet_Zone', true);
    ['screenOn', 'startApplication', 'toForeground', 'loadStartURL', 'textToSpeech'].forEach(c => setS(F + c, false));
    const E = new Eingang(adapter, { egProbe: false, _egTakt: 0.01, egNachtAn: false, egTuerAn: false, egPostAn: false, egPushover: '', egAnsage: '',
        egDbUser: 'dbuser', egDbPass: 'geheim', egLivePort: 18097 });
    const orig = E.dbAnfrage.bind(E);
    E.dbAnfrage = (pfad, m) => { const r = http.request({ host: '127.0.0.1', port: 18080, path: '/bha-api/' + pfad, method: m || 'GET', timeout: 3000,
        headers: { Authorization: 'Basic ' + Buffer.from('dbuser:geheim').toString('base64') } }); return r; };
    M.push(E); ok(await E.start(), 'Start mit Livebild');
    ok(E.c.dbIp === '127.0.0.1', 'IP aus dem Doorbird-Adapter übernommen');
    await warte(100);
    let r = await holen('/status'); ok(r.code === 200 && JSON.parse(r.b).klingelt === false && r.cors === '*', 'Status abrufbar, CORS offen');
    r = await holen('/live'); ok(r.code === 200 && /multipart/.test(r.typ) && /BILD/.test(r.b), 'Livebild wird durchgereicht');
    r = await holen('/ton'); ok(r.code === 200 && r.typ === 'audio/basic', 'Ton wird durchgereicht');
    r = await holen('/licht', 'POST'); ok(r.code === 200 && anfragen.some(a => a[0] === '/bha-api/light-on.cgi'), 'Licht an');
    r = await holen('/oeffnen?relais=1', 'POST'); ok(r.code === 200 && anfragen.some(a => a[0] === '/bha-api/open-door.cgi?r=1'), 'Tür öffnen über Relais 1');
    r = await holen('/oeffnen'); ok(r.code === 404, 'Tür öffnen nur per POST');
    // Klingeln → Livebild statt App
    setS('doorbird.0.Doorbell.1.trigger', true); await warte(50);
    ok(states['smarthome-dashboard.0.eingang.Klingel_Live'].val > 0, 'Klingeln setzt Klingel_Live');
    ok(!befehle.some(b => b[0] === F + 'startApplication'), 'Doorbird-App wird nicht gestartet');
    ok(befehle.some(b => b[0] === F + 'toForeground'), 'Tablet holt das Dashboard nach vorn');
    r = await holen('/status'); ok(JSON.parse(r.b).klingelt === true, 'Status meldet Klingeln');
    r = await holen('/schliessen', 'POST'); await warte(20); ok(states['smarthome-dashboard.0.eingang.Klingel_Live'].val === 0, 'Schließen setzt zurück');
    // falsches Passwort
    E.dbAnfrage = orig; E.c.dbIp = '127.0.0.1';
    await E.stop(); bird.close();
    ok(!logs.some(l => l.includes('geheim')), 'Passwort taucht nirgends im Log auf');
    console.log('alle Livebild-Tests bestanden'); process.exit(0);
})().catch(e => fail(e.stack));
