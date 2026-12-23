// Testet lib/tv.js und lib/heizung.js mit nachgebildetem ioBroker und einer lokalen XMLTV-Quelle.
// Aufruf: node test/tvheiz-test.js [Ordner mit den bisherigen Scripts]
const http = require('http'), zlib = require('zlib'), fs = require('fs'), path = require('path');
const { TvProgramm, tvAusScript } = require('../lib/tv');
const { SommerWinter, heizungAusScript } = require('../lib/heizung');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));

const z = t => { const d = new Date(t); const p = n => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00 +0000`; };
const jetzt = Date.now();
const xml = `<?xml version="1.0"?><tv>
<channel id="DasErste.de"><display-name>Das Erste</display-name></channel><channel id="zdf.de"><display-name>ZDF HD</display-name></channel><channel id="arte.de"><display-name>arte</display-name></channel>
<programme start="${z(jetzt - 1800e3)}" stop="${z(jetzt + 1800e3)}" channel="DasErste.de"><title>Tagesschau &amp; Wetter</title><desc>Nachrichten</desc><icon src="http://bild.example/1.jpg"/></programme>
<programme start="${z(jetzt + 1800e3)}" stop="${z(jetzt + 7200e3)}" channel="DasErste.de"><title>Tatort</title></programme>
<programme start="${z(jetzt - 600e3)}" stop="${z(jetzt + 600e3)}" channel="zdf.de"><title>heute</title></programme>
<programme start="${z(jetzt)}" stop="${z(jetzt + 600e3)}" channel="arte.de"><title>nicht gewünscht</title></programme></tv>`;
let xmlAn = true;
const srv = http.createServer((req, res) => {
    if (req.url === '/epg.xml.gz') { if (!xmlAn) { res.statusCode = 404; return res.end(); } return res.end(zlib.gzipSync(xml)); }
    if (req.url === '/rss') return res.end(`<rss><item><title>20:15 | ZDF | Krimi</title><description>spannend</description></item></rss>`);
    res.statusCode = 404; res.end();
});

const states = {}, objs = {}, logs = [], gesendet = [];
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
    sendTo(inst, cmd, msg) { gesendet.push([inst, cmd, msg]); if (antwortet) setTimeout(() => setS('mqtt.1.vito.hk1_betriebsart', Number(msg.message)), 10); },
};
let antwortet = true;

srv.listen(18090, async () => {
    // ===== TV =====
    const T = new TvProgramm(adapter, { tvProbe: true, tvXmltvUrl: 'http://127.0.0.1:18090/epg.xml.gz', _tvRss: { test: ['http://127.0.0.1:18090/rss'] },
        tvSender: [{ name: 'Das Erste', alias: 'ARD, Das Erste' }, { name: 'ZDF', alias: 'ZDF' }], tvHauptsender: 'Das Erste' }); M = [T];
    await T.start(); await T.holen();
    const p = JSON.parse(states['smarthome-dashboard.0.tv.Programm'].val);
    ok(p.quelle === 'xmltv' && p.sender.length === 2, 'XMLTV (gzip) gelesen, nur gewünschte Sender');
    ok(p.sender[0].sendungen.length === 2 && p.sender[0].sendungen[0].t === 'Tagesschau & Wetter' && p.sender[0].sendungen[0].b === 'https://bild.example/1.jpg', 'Titel, Bild (https), Reihenfolge');
    ok(states['smarthome-dashboard.0.tv.Jetzt_Hauptsender'].val === 'Tagesschau & Wetter', 'Jetzt auf dem Hauptsender');
    xmlAn = false; await T.holen();
    const r = JSON.parse(states['smarthome-dashboard.0.tv.Programm'].val);
    ok(r.quelle === 'test' && r.sender[1].sendungen[0].t === 'Krimi', 'Ersatz über RSS');
    await T.stop();

    // ===== Sommer/Winter =====
    const SW = '0_userdata.0.Heizung.Sommer-/Winterbetrieb', cfg = { heizTado: 'tado.0.1.Rooms', heizRaeume: '2, 3', _heizPruefSek: 0.05 };
    setS(SW, false); setS('mqtt.1.vito.LWT', 'online'); setS('mqtt.1.vito.hk1_betriebsart', 2);
    const P = new SommerWinter(adapter, Object.assign({ heizProbe: true }, cfg)); M = [P];
    await P.start();
    setS(SW, true); await warte(50);
    ok(logs.some(l => /Probe: Sommerbetrieb – würde tado-Räume 2, 3 AUS schalten und die Therme auf "Nur Warmwasser"/.test(l)), 'Probe meldet Sommer');
    ok(!gesendet.length && !states['tado.0.1.Rooms.2.setting.power'], 'Probe schaltet nichts');
    await P.stop();
    const L = new SommerWinter(adapter, Object.assign({ heizProbe: false }, cfg)); M = [L];
    await L.start();
    setS(SW, false); await warte(2300);
    ok(gesendet.length === 1 && gesendet[0][2].topic === 'vito/hk1_betriebsart/set' && gesendet[0][2].message === '2', 'Winter: Therme per MQTT auf 2');
    ok(states['tado.0.1.Rooms.2.overlayClearZone'].val === true && states['tado.0.1.Rooms.3.overlayClearZone'].ack === false, 'Winter: tado-Overlays gelöscht (nacheinander)');
    await warte(100);
    ok(logs.some(l => /Therme meldet "Heizen \+ Warmwasser" ✓/.test(l)), 'Rückmeldung der Therme geprüft');
    antwortet = false; gesendet.length = 0;
    setS(SW, true); await warte(400);
    ok(gesendet.length === 3 && logs.some(l => /WARN.*meldet weiterhin/.test(l)), 'ohne Rückmeldung: 3 Versuche, dann Warnung');
    ok(states['tado.0.1.Rooms.2.setting.power'].val === 'OFF', 'Sommer: tado-Raum AUS');
    setS('mqtt.1.vito.LWT', 'offline'); setS(SW, false); await warte(50);
    ok(logs.some(l => /Splitter nicht online/.test(l)), 'Splitter offline → Warnung');
    await L.stop();

    const dir = process.argv[2];
    if (dir) {
        const tv = tvAusScript(fs.readFileSync(path.join(dir, 'TV_Programm.js'), 'utf8'));
        ok(tv.tvSender.length === 8 && tv.tvHauptsender && /^https/.test(tv.tvXmltvUrl), 'aus Script TV: ' + tv.tvSender.map(s => s.name).join(', '));
        const hz = heizungAusScript(fs.readFileSync(path.join(dir, 'Heizung_Sommer_Winterbetrieb.js'), 'utf8'));
        ok(hz.heizRaeume.split(',').length === 9 && hz.heizBaSommer === 1 && /Rooms$/.test(hz.heizTado), 'aus Script Heizung: Räume ' + hz.heizRaeume);
    }
    console.log('\n' + logs.join('\n'));
    srv.close(); process.exit(0);
});
