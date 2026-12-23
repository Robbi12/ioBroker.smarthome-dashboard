// Testet lib/fritz.js mit zwei nachgebildeten Fritzboxen (TR-064).
// Aufruf: node test/fritz-test.js [Ordner mit den bisherigen Scripts]
const http = require('http'), fs = require('fs'), path = require('path');
const { Basis } = require('../lib/basis');
const { Fritzbox, fritzAusScript } = require('../lib/fritz');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
Basis.prototype.minutenTakt = function () {};

function box(port, start) {
    const z = Object.assign({ wlan: { 1: true, 2: true, 3: false }, ssid: 'Gast', pw: 'alt', ab: true, aufrufe: [] }, start);
    const srv = http.createServer((req, res) => {
        let b = ''; req.on('data', c => b += c); req.on('end', () => {
            const a = (/SOAPACTION/i.test(JSON.stringify(req.headers)) ? (/#(\w+)"/.exec(req.headers.soapaction) || [])[1] : '') || '';
            z.aufrufe.push(req.url + ' ' + a);
            const n = (/wlanconfig(\d)/.exec(req.url) || [])[1], arg = k => (new RegExp(`<${k}>([^<]*)</${k}>`).exec(b) || [])[1];
            const ok = x => res.end(`<s:Envelope><s:Body>${x || ''}</s:Body></s:Envelope>`);
            if (req.url.startsWith('/calllist')) return res.end(`<root><Call><Id>7</Id><Type>2</Type><Caller>0911123</Caller><Called>SIP</Called><Name>Oma</Name><Date>23.12.26 18:00</Date><Duration>0:00</Duration></Call><Call><Id>6</Id><Type>3</Type><Caller>SIP</Caller><Called>0171</Called><Date>23.12.26 17:00</Date></Call><Call><Id>5</Id><Type>9</Type></Call></root>`);
            if (n === '4') { res.statusCode = 500; return res.end('<errorCode>401</errorCode>'); }
            if (n && a === 'GetInfo') return ok(`<NewEnable>${z.wlan[n] ? 1 : 0}</NewEnable><NewSSID>${n === '3' ? z.ssid : 'Haus'}</NewSSID>`);
            if (n && a === 'SetEnable') { z.wlan[n] = arg('NewEnable') === '1'; return ok(); }
            if (n && a === 'SetSecurityKeys') { z.pw = arg('NewKeyPassphrase'); return ok(); }
            if (n && a === 'GetSecurityKeys') return ok(`<NewKeyPassphrase>${z.pw}</NewKeyPassphrase>`);
            if (n && a === 'SetSSID') { z.ssid = arg('NewSSID'); return ok(); }
            if (/x_tam/.test(req.url) && a === 'GetInfo') return ok(`<NewEnable>${z.ab ? 1 : 0}</NewEnable>`);
            if (/x_tam/.test(req.url) && a === 'SetEnable') { z.ab = arg('NewEnable') === '1'; return ok(); }
            if (/WANIPConn1/.test(req.url)) return ok('<NewExternalIPAddress>1.2.3.4</NewExternalIPAddress>');
            if (/x_contact/.test(req.url)) return ok(`<NewCallListURL>http://127.0.0.1:${port}/calllist.lua?sid=1</NewCallListURL>`);
            res.statusCode = 500; res.end('<errorDescription>unbekannt</errorDescription>');
        });
    });
    srv.listen(port); z.srv = srv; return z;
}

const states = {}, objs = {}, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.test.0') => { states[id] = { val, ack, ts: Date.now(), lc: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || (objs[id].type || 'state') === type)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const F = '0_userdata.0.Fritz', G = '0_userdata.0.GastWLAN', PF = 'smarthome-dashboard.0.probe.Fritz', PG = 'smarthome-dashboard.0.probe.GastWLAN';

(async () => {
    const h = box(18070), z = box(18071, { ssid: 'Alt', pw: 'anders' });
    setS(F + '.states.wlanGuest', false); setS(G + '.NeuBeimEinschalten', true);
    const cfg = { fritzIp: '127.0.0.1', fritzUser: 'u', fritzPass: 'p', _fritzPort: 18070, fritzZusatz: [{ name: 'Gang', ip: '127.0.0.1', _port: 18071 }], gastBereitSek: 0.05 };

    // ===== Probebetrieb =====
    const P = new Fritzbox(adapter, Object.assign({ fritzProbe: true }, cfg)); M = [P];
    ok(await P.start(), 'Start im Probebetrieb');
    ok(states[PF + '.states.wlan24'].val === true && states[PF + '.states.ab'].val === true && states[PF + '.states.externalIP'].val === '1.2.3.4', 'Probe: Schalter + externe IP gelesen');
    const all = JSON.parse(states[PF + '.calllists.all.json'].val);
    ok(all.length === 2 && states[PF + '.calllists.missed.count'].val === 1 && JSON.parse(states[PF + '.calllists.missed.json'].val)[0].name === 'Oma', 'Probe: Anrufliste (laufende Gespräche ausgelassen), verpasst: Oma');
    ok(states[PG + '.SSID'].val === 'Gast' && z.ssid === 'Alt', 'Probe: SSID gelesen, zweite Fritzbox NICHT angeglichen');
    setS(F + '.states.wlanGuest', true, false, 'system.adapter.web.0'); await warte(50);
    ok(h.wlan[3] === false && logs.some(l => /Probe: würde Gast-WLAN einschalten \(vorher neues Passwort\)/.test(l)), 'Probe: Schalten nur gemeldet');
    await P.stop(); setS(F + '.states.wlanGuest', false);

    // ===== Echtbetrieb =====
    logs.length = 0;
    const L = new Fritzbox(adapter, Object.assign({ fritzProbe: false }, cfg)); M = [L];
    ok(await L.start(), 'Start im Echtbetrieb');
    ok(z.ssid === 'Gast' && z.pw === 'alt', 'zweite Fritzbox beim Start angeglichen (Name, Passwort)');
    setS(F + '.states.wlanGuest', true, false, 'system.adapter.web.0'); await warte(150);
    ok(h.wlan[3] === true && z.wlan[3] === true, 'Gast-WLAN an – auf beiden Fritzboxen');
    ok(h.pw !== 'alt' && h.pw.length === 16 && /^[A-HJ-NP-Za-km-z2-9]+$/.test(h.pw) && z.pw === h.pw, 'vorher neues 16-stelliges Passwort (ohne 0/O/1/l/I), auf beiden gleich');
    ok(states[G + '.Passwort'].val === h.pw && states[G + '.Geaendert'].val > 0, 'Passwort fürs Dashboard (QR-Code) gespeichert');
    await warte(100);
    ok(states[G + '.Bereit'].val === true, 'Gast-WLAN „bereit“ nach der Wartezeit');
    const pw1 = h.pw;
    setS(G + '.NeuesPasswort', true, false, 'system.adapter.web.0'); await warte(100);
    ok(h.pw !== pw1 && states[G + '.NeuesPasswort'].val === false, 'Knopf „Neues Passwort“');
    setS(F + '.states.ab', false, false, 'system.adapter.web.0'); await warte(50);
    ok(h.ab === false, 'Anrufbeantworter ausgeschaltet');
    await L.stop(); h.srv.close(); z.srv.close();

    const dir = process.argv[2];
    if (dir) {
        const n = fritzAusScript(fs.readFileSync(path.join(dir, 'Fritz_Direkt.js'), 'utf8'));
        console.log(JSON.stringify(n));
        ok(n.fritzZusatz.length === 1 && n.fritzMinuten === 2 && n.gastPwLaenge === 16 && !n.fritzPass, 'aus Script: weitere Fritzbox, Takt, Passwortlänge (Platzhalter nicht übernommen)');
    }
    console.log('\n' + logs.join('\n'));
    process.exit(0);
})();
