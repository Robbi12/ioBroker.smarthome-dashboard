// Testet lib/anwesenheit.js mit nachgebildetem Adapter und nachgebildeter Fritzbox (TR-064 auf 127.0.0.1:49000).
const http = require('http'), fs = require('fs'), path = require('path');
const { Anwesenheit, ausScriptLesen } = require('../lib/anwesenheit');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };

const aktiv = new Set();   // aktive IPs in der „Fritzbox“
const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
        const ip = (/<NewIPAddress>([^<]*)/.exec(b) || [])[1];
        if (/GetHostListPath/.test(b)) return res.end('<NewX_AVM-DE_HostListPath>/liste.xml</NewX_AVM-DE_HostListPath>');
        if (req.url === '/liste.xml') return res.end('<List></List>');
        if (ip) return res.end(`<NewMACAddress>AA:BB:CC:00:00:0${ip.slice(-1)}</NewMACAddress><NewHostName>handy${ip.slice(-1)}</NewHostName><NewActive>${aktiv.has(ip) ? 1 : 0}</NewActive>`);
        res.statusCode = 500; res.end('<errorCode>714</errorCode>');
    });
});

const states = {}, objs = {}, logs = [], subs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let A;
const setS = (id, val, ext = {}) => { const alt = states[id]; const now = ext.ts || Date.now();
    states[id] = { val, ack: true, ts: now, lc: alt && alt.val === val ? alt.lc : now, from: ext.from || 'system.adapter.test.0' };
    objs[id] = objs[id] || { type: 'state' };
    if (A && subs.some(p => match(p, id))) A.stateChange(id, states[id]); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || objs[id].type === type)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async getForeignStateAsync(id) { return states[id] || null; },
    async setForeignStateAsync(id, val) { setS(id, val, { from: 'system.adapter.smarthome-dashboard.0' }); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates(p) { subs.push(p); }, unsubscribeForeignStates() {},
};
const warte = ms => new Promise(r => setTimeout(r, ms));
const T = '0_userdata.0.Anwesenheit', N = 'smarthome-dashboard.0.anwesenheit';

srv.listen(49000, '127.0.0.1', async () => {
    // Umgebung: UniFi-Client von Anna online, tado für Ben, radar für Ben, altes Script-Ergebnis
    setS('unifi-network.0.clients.aa_bb_cc_00_00_01.is_online', true);
    setS('unifi-network.0.clients.aa_bb_cc_00_00_01.ap_name', 'Flur');
    setS('unifi-network.0.clients.aa_bb_cc_00_00_01.essid', 'Haus');
    setS('tado.0.1.Mobile_Devices.7.location.atHome', true, { ts: Date.now() - 3600e3 });
    setS('tado.0.1.Mobile_Devices.7.location.stale', false);
    setS('radar2.0.Ben._here', false);
    setS(T + '.Anna', false); setS(T + '.Ben', true);
    setS('0_userdata.0.Doorbird.Geöffnet_von', '');
    aktiv.add('10.0.0.2');   // Bens Handy im Fritz-WLAN

    A = new Anwesenheit(adapter, { anwProbe: true, fritzIp: '127.0.0.1', fritzUser: 'u', fritzPass: 'p', intervallSek: 600,
        tuerDp: '0_userdata.0.Doorbird.Geöffnet_von',
        nachtVon: 0, nachtBis: 0, personen: [{ name: 'Anna', ip: '10.0.0.1', mac: 'AA:BB:CC:00:00:01' }, { name: 'Ben', ip: '10.0.0.2', radar: 'radar2.0.Ben._here', tado: 'tado.0.1.Mobile_Devices.7' }] });
    ok(await A.start(), 'Start im Probebetrieb');
    ok(states[N + '.Anna'].val === true && states[N + '.Details.Anna_Quelle'].val === 'UniFi', 'Anna anwesend über UniFi');
    ok(states[N + '.Ben'].val === true && states[N + '.Details.Ben_Quelle'].val === 'WLAN', 'Ben anwesend über Fritzbox');
    ok(!states[T + '.Anna'].from.includes('smarthome'), 'Script-Datenpunkte bleiben im Probebetrieb unberührt');
    ok(logs.some(l => /Vergleich Anna: Adapter anwesend, Script abwesend/.test(l)), 'Abweichung zum Script wird gemeldet');
    ok(/Anna: abweichend/.test(states[N + '.Vergleich'].val), 'Vergleich-Datenpunkt');

    // Ben geht: tado wechselt frisch auf unterwegs, Fritzbox hinkt (Handy noch „aktiv“) → sofort abwesend
    setS('tado.0.1.Mobile_Devices.7.location.atHome', false);
    await A.lauf();
    ok(states[N + '.Ben'].val === false, 'Ben sofort abwesend über tado, obwohl die Fritzbox noch hinkt');
    // Anna: UniFi offline → Echtzeit-Lauf, bleibt erst in der Karenzzeit anwesend
    setS('unifi-network.0.clients.aa_bb_cc_00_00_01.is_online', false);
    await warte(50); await A.lauf();
    ok(states[N + '.Anna'].val === true, 'Anna bleibt während der Karenzzeit anwesend');
    // Anna verlässt das UniFi-WLAN; radar2 meldet noch „da“ (lasthere älter als UniFi-zuletzt-gesehen) → Radar zählt nicht, nach der Karenz weg
    setS('unifi-network.0.clients.aa_bb_cc_00_00_01.last_seen', Math.round((Date.now() - 3 * 60000) / 1000));
    setS('radar2.0.Anna._here', true); setS('radar2.0.Anna.lasthere', new Date(Date.now() - 4 * 60000).toISOString());
    A.c.personen[0].radar = 'radar2.0.Anna._here'; await A.abo('radar2.0.Anna.*'); A.zustand.Anna.gesehen = Date.now() - 6 * 60000; A.unifiIndexTs = 0;
    await A.lauf();
    ok(states[N + '.Anna'].val === false && logs.some(l => /Anna: Radar meldet noch/.test(l)), 'Radar hält Anna nach Verlassen des UniFi-WLANs nicht fest');
    // sieht das Radar das Handy danach wieder (z. B. im Fritz-WLAN), zählt es
    setS('radar2.0.Anna.lasthere', new Date().toISOString()); await A.lauf();
    ok(states[N + '.Anna'].val === true && states[N + '.Details.Anna_Quelle'].val === 'Radar', 'Radar zählt, wenn es das Handy nach UniFi gesehen hat');
    A.c.personen[0].radar = '';
    // Haustür per Fingerabdruck von Ben → anwesend; per App → zählt nicht
    aktiv.delete('10.0.0.2');
    setS('0_userdata.0.Doorbird.Geöffnet_von', 'Haustür per App geöffnet von Ben'); await warte(50);
    ok(states[N + '.Ben'].val === false, 'Öffnen per App zählt nicht');
    setS('0_userdata.0.Doorbird.Geöffnet_von', 'Haustür geöffnet mit Fingerabdruck von Ben'); await warte(100);
    ok(states[N + '.Ben'].val === true && states[N + '.Details.Ben_Quelle'].val === 'Haustür', 'Ben anwesend über Haustür');
    const v = JSON.parse(states[N + '.Details.Ben_Verlauf'].val);
    ok(v.length === 3 && v[1].q === 'tado' && v[2].q === 'Haustür', 'Verlauf: ' + v.map(x => (x.da ? '+' : '-') + x.q).join(' '));
    // Ben ist über die Haustür heimgekommen; 40 Min später: Haustür-Frist vorbei, Handy nicht im WLAN, Radar weg, aber tado „zu Hause“ → bleibt anwesend
    setS('tado.0.1.Mobile_Devices.7.location.atHome', true, { ts: Date.now() - 3600e3 }); A.zustand.Ben.tuer = Date.now() - 40 * 60000; A.zustand.Ben.gesehen = Date.now() - 40 * 60000; A.zustand.Ben.nachtLog = false;
    await warte(300); await A.lauf();
    ok(states[N + '.Ben'].val === true && logs.some(l => /Ben – Handy nicht im WLAN, tado meldet „zu Hause“/.test(l)), 'tado „zu Hause“ hält Ben anwesend, obwohl WLAN/Radar ihn nicht sehen');
    setS('tado.0.1.Mobile_Devices.7.location.atHome', false); await A.lauf();
    ok(states[N + '.Ben'].val === false, 'tado meldet unterwegs → Ben abwesend');
    setS('0_userdata.0.Doorbird.Geöffnet_von', ''); setS('0_userdata.0.Doorbird.Geöffnet_von', 'Haustür geöffnet mit Fingerabdruck von Ben'); await warte(100);
    // Ben stellt sein Handy auf feste MAC: UniFi sieht es über die IP mit neuer MAC → wird für die Fritzbox übernommen
    setS(N + '.Geraete.Ben_Name', 'PC-AA-BB-CC-00-00-02'); A.zustand.Ben.name = 'PC-AA-BB-CC-00-00-02';
    setS('unifi-network.0.clients.aa_bb_cc_00_00_09.ip', '10.0.0.2');
    setS('unifi-network.0.clients.aa_bb_cc_00_00_09.is_online', true); A.unifiIndexTs = 0; A.unifiInfo(A.c.personen[1]);
    ok(states[N + '.Geraete.Ben_MAC'].val === 'AA:BB:CC:00:00:09' && A.zustand.Ben.name === '' && logs.some(l => /UniFi meldet die MAC AA:BB:CC:00:00:09/.test(l)), 'neue feste MAC aus UniFi übernommen, alter Gerätename vergessen');
    A.stop();

    // Echtbetrieb schreibt in die Script-Datenpunkte
    const B = new Anwesenheit(adapter, { anwProbe: false, fritzIp: '127.0.0.1', fritzUser: 'u', fritzPass: 'p', intervallSek: 600, nachtVon: 0, nachtBis: 0, personen: [{ name: 'Anna', ip: '10.0.0.1', mac: 'AA:BB:CC:00:00:01' }] });
    setS('unifi-network.0.clients.aa_bb_cc_00_00_01.is_online', true);
    await B.start(); B.stop();
    ok(states[T + '.Anna'].val === true && states[T + '.Anna'].from.includes('smarthome'), 'Echtbetrieb schreibt nach ' + T);

    // Handy-App meldet sich selbst (HTTP auf appPort)
    const holen = pfad => new Promise((ok2, f2) => http.get({ host: '127.0.0.1', port: 18096, path: pfad }, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => ok2({ code: r.statusCode, j: JSON.parse(d) })); }).on('error', f2));
    const Cx = new Anwesenheit(adapter, { anwProbe: true, fritzIp: '127.0.0.1', fritzUser: 'u', fritzPass: 'p', intervallSek: 600, nachtVon: 0, nachtBis: 0, karenzMin: 0,
        appPort: 18096, nutzeUnifi: false, personen: [{ name: 'Cara', ip: '10.0.0.7', tado: 'tado.0.1.Mobile_Devices.9' }] });
    setS('tado.0.1.Mobile_Devices.9.location.atHome', true); states['tado.0.1.Mobile_Devices.9.location.atHome'].lc = Date.now() - 7200e3; setS('tado.0.1.Mobile_Devices.9.location.stale', false);
    ok(await Cx.start(), 'Start mit Handy-App-Dienst'); await warte(100);
    ok(states[N + '.Cara'].val === false, 'Cara anfangs abwesend');
    let ra = await holen('/personen'); ok(ra.j.personen.includes('Cara'), 'Personenliste für die App');
    ra = await holen('/anwesenheit?name=xyz&wlan=1'); ok(ra.code === 404, 'unbekannte Person abgelehnt');
    ra = await holen('/anwesenheit?name=cara&wlan=1&grund=start'); await warte(100);
    ok(ra.j.ok && states[N + '.Cara'].val === true && states[N + '.Details.Cara_Quelle'].val === 'App' && states[N + '.Details.Cara_App'].val === true, 'App meldet Heim-WLAN → Cara anwesend über App');
    Cx.zustand.Cara.ankunftTs = Date.now() - 1000; Cx.zustand.Cara.gesehen = Date.now() - 60000;
    await holen('/anwesenheit?name=Cara&wlan=0&grund=weg'); await warte(100);
    ok(states[N + '.Cara'].val === false && JSON.parse(states[N + '.Details.Cara_Verlauf'].val).pop().q === 'App', 'App meldet Verlassen → Cara abwesend (Quelle App)');
    // Herzschlag bleibt aus → nach appMax gilt die App nicht mehr als „da“
    await holen('/anwesenheit?name=Cara&wlan=1&grund=da'); await warte(100);
    ok(states[N + '.Cara'].val === true, 'wieder da');
    // App seit 18 Min still, Fritzbox sieht nichts, tado „zu Hause“ (z. B. nachts) → bleibt anwesend
    Cx.zustand.Cara.app.ts = Date.now() - 18 * 60000; Cx.zustand.Cara.ankunftTs = Date.now() - 40 * 60000; Cx.zustand.Cara.gesehen = Date.now() - 1 * 60000; await Cx.lauf();
    ok(states[N + '.Cara'].val === true, 'App still seit 18 Min, aber tado zu Hause → bleibt anwesend (Nacht)');
    // … und tado meldet unterwegs → nicht bis appMax (25) warten
    setS('tado.0.1.Mobile_Devices.9.location.atHome', false); Cx.cache.set('tado.0.1.Mobile_Devices.9.location.atHome', states['tado.0.1.Mobile_Devices.9.location.atHome']); await Cx.lauf();
    ok(states[N + '.Cara'].val === false && logs.some(l => /App zählt nicht mehr/.test(l)), 'App still + Fritzbox nichts + tado unterwegs → abwesend');
    setS('tado.0.1.Mobile_Devices.9.location.atHome', true); states['tado.0.1.Mobile_Devices.9.location.atHome'].lc = Date.now() - 7200e3; Cx.cache.set('tado.0.1.Mobile_Devices.9.location.atHome', states['tado.0.1.Mobile_Devices.9.location.atHome']);
    await holen('/anwesenheit?name=Cara&wlan=1&grund=da'); await warte(100); ok(states[N + '.Cara'].val === true, 'wieder da (2)');
    Cx.zustand.Cara.app.ts = Date.now() - 30 * 60000; Cx.zustand.Cara.ankunftTs = Date.now() - 40 * 60000; Cx.zustand.Cara.gesehen = Date.now() - 30 * 60000; await Cx.lauf();
    ok(states[N + '.Cara'].val === false && states[N + '.Details.Cara_App'].val === false, 'ohne Herzschlag seit 25 Min → abwesend');
    // radar2-Zeitformat _lastHere
    Cx.cache.set('radar2.0.Ben._lastHere', { val: '2026-12-24@23:51:55' });
    ok(Cx.radarZuletzt('radar2.0.Ben._here') === Date.parse('2026-12-24T23:51:55'), 'radar2 _lastHere wird gelesen');
    Cx.stop();

    // ohne Passwort kein Start
    ok(!(await new Anwesenheit(adapter, { personen: [{ name: 'X' }] }).start()), 'ohne Fritzbox-Zugang kein Start');

    // Einstellungen aus dem Script lesen (Script-Datei als Argument: node test/anw-test.js Anwesenheit_Fritz.js)
    if (!process.argv[2]) { console.log('(Script-Übernahme nicht getestet – keine Datei angegeben)'); srv.close(); process.exit(0); }
    const src = fs.readFileSync(process.argv[2], 'utf8');
    objs['script.js.common.Anwesenheit_Fritz'] = { _id: 'script.js.common.Anwesenheit_Fritz', type: 'script', common: { name: 'Anwesenheit_Fritz', enabled: true, source: src } };
    const r = await ausScriptLesen(adapter);
    ok(r.native.personen.length === 3 && r.native.personen.every(p => p.name && p.tado), 'aus Script: ' + r.native.personen.map(p => p.name).join(', '));
    ok(r.native.karenzMin === 5 && r.native.nachtVon === 23 && r.native.nachtBis === 7 && r.native.nutzeUnifi === true, 'aus Script: Zeiten und Schalter');
    ok(!r.native.fritzPass, 'Platzhalter-Passwort wird nicht übernommen');

    console.log('\n' + logs.filter(l => !/^Fritzbox meldet/.test(l)).join('\n'));
    srv.close(); process.exit(0);
});
