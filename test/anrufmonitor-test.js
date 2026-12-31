'use strict';
// Anrufmonitor: kleine Fritzbox auf Port 1012 nachbauen, RING/CONNECT/DISCONNECT schicken, Datenpunkt prüfen
const net = require('net');
const { Fritzbox } = require('../lib/fritz');
const states = {}, logs = [];
const adapter = { namespace: 'smarthome-dashboard.0', log: { info: t => logs.push(t), warn: t => logs.push('W ' + t), error: t => logs.push('E ' + t), debug: () => {} },
    setForeignObjectNotExistsAsync: async () => {}, setForeignStateAsync: async (id, v) => { states[id] = v; } };
let fehler = 0; const ok = (b, t) => { console.log((b ? 'ok  ' : 'FEHLER ') + t); if (!b) fehler++; };
const warte = ms => new Promise(r => setTimeout(r, ms));
(async () => {
    let sock; const srv = net.createServer(s => { sock = s; }); await new Promise(r => srv.listen(1012, '127.0.0.1', r));
    const F = new Fritzbox(adapter, { fritzProbe: false, fritzIp: '10.9.9.9', fritzMonitorIp: '127.0.0.1', fritzPrefix: '0_userdata.0.Fritz' });
    F.namen['01701234567'] = 'Anna';
    F.anrufmonitor(); await warte(200);
    const J = () => JSON.parse(states['0_userdata.0.Fritz.anruf.json'] || '{}');
    sock.write('30.12.26 21:58:01;RING;0;+491701234567;0821999;SIP0;\n'); await warte(100);
    ok(J().status === 'klingelt' && J().name === 'Anna' && J().nummer === '+491701234567', 'RING → klingelt, Name aus Anrufliste (+49 ↔ 0 erkannt)');
    sock.write('30.12.26 21:58:09;CONNECT;0;10;+491701234567;\n'); await warte(100);
    ok(J().status === 'gespräch', 'CONNECT → gespräch');
    F.leseAnrufe = async () => { F._gelesen = true; };
    sock.write('30.12.26 21:59:00;DISCONNECT;0;51;\n'); await warte(100);
    ok(J().status === '', 'DISCONNECT → leer');
    sock.write('30.12.26 22:00:00;RING;1;08001;0821999;SIP0;\n30.12.26 22:00:05;DISC'); await warte(80); sock.write('ONNECT;1;0;\n'); await warte(100);
    ok(J().status === '' && logs.some(l => /Telefon klingelt: 08001/.test(l)), 'Zeile in zwei Stücken + unbekannte Nummer');
    await warte(4100); ok(F._gelesen === true, 'nach Auflegen Anrufliste neu gelesen');
    sock.destroy(); await warte(200); ok(!F.gestoppt, 'Verbindung weg → wartet auf Neuverbindung');
    await F.stop(); srv.close();
    console.log(fehler ? `${fehler} FEHLER` : 'alle Tests ok'); process.exit(fehler ? 1 : 0);
})();
