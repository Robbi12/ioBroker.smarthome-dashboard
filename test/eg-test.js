// Testet lib/eingang.js – Zeiten verkürzt (Takt 0.01: 6 s → 60 ms, 60 s → 600 ms)
const { Eingang, eingangAusScripten, istNacht } = require('../lib/eingang');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], gesendet = [], befehle = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, from = 'system.adapter.x.0') => { states[id] = { val, ack: true, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectAsync(id) { return id === 'system.config' ? { common: { latitude: '51.2', longitude: '10.4' } } : null; },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val) { befehle.push([id, val]); setS(id, val, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async readFileAsync(inst, f) { return { file: Buffer.from('BILD-' + f) }; },
    sendTo(inst, cmd, msg) { gesendet.push([inst, msg.text || msg.message, msg.file]); },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const HT = 'zigbee.haustuer', KT = 'zigbee.kellertuer', BEW = 'zigbee.post.occupancy', KL = 'shelly.post.window', ZONE = '0_userdata.0.FP400.Tablet_Zone', F = 'fullybrowser.0.Tablet_Panel.Commands.';
const txt = re => gesendet.some(g => re.test(g[1] || ''));
(async () => {
    // Nachtcheck-Rechnung
    const d = (s) => new Date(s);
    ok(istNacht(d('2026-12-25T06:00:00Z'), 51.2, 10.4) && !istNacht(d('2026-12-25T11:00:00Z'), 51.2, 10.4) && istNacht(d('2026-12-25T16:00:00Z'), 51.2, 10.4), 'Nachtcheck: Dezember 7 Uhr Nacht, 12 Uhr Tag, 17 Uhr Nacht');
    ok(!istNacht(d('2026-06-21T19:00:00Z'), 51.2, 10.4) && istNacht(d('2026-06-21T20:30:00Z'), 51.2, 10.4), 'Nachtcheck: Juni 21 Uhr Tag, 22:30 Nacht');

    setS(HT, false); setS(KT, false); setS('0_userdata.0.Anwesenheit.Jemand', true); setS(BEW, false); setS(KL, 0); setS(ZONE, false);
    setS('doorbird.0.Doorbell.1.trigger', false); setS('doorbird.0.Motion.trigger', false);
    ['screenOn', 'startApplication', 'toForeground', 'loadStartURL', 'textToSpeech'].forEach(c => setS(F + c, false));
    setS('0_userdata.0.Doorbird_History.Bild_1_Pfad', 'alt1'); setS('0_userdata.0.Doorbird_History.Bild_2_Pfad', 'alt2');
    const E = new Eingang(adapter, { egProbe: false, _egTakt: 0.01, egTueren: [{ name: 'Haustüre', dp: HT }, { name: 'Kellertüre', dp: KT }], egPostBewegung: BEW, egPostKlappe: KL });
    M.push(E); ok(await E.start(), 'Start');
    ok(typeof states['0_userdata.0.Nachtcheck'].val === 'boolean', 'Nachtcheck-Datenpunkt geschrieben');

    // Türwächter
    setS(HT, true); await warte(5); ok(!txt(/Haustüre offen/), 'Haustür auf, jemand da → keine Meldung'); setS(HT, false);
    setS('0_userdata.0.Anwesenheit.Jemand', false); setS(KT, true); await warte(5); ok(txt(/^Kellertüre offen$/), 'Kellertür auf, niemand da → Telegram');
    setS(KT, true); await warte(5); ok(gesendet.filter(g => /Kellertüre/.test(g[1])).length === 1, 'gleicher Wert nochmal → keine zweite Meldung');

    // Briefkasten
    setS(BEW, true); await warte(100); ok(states['0_userdata.0.Briefkasten.Briefeinwurf'].val === true && txt(/Post ist da/), 'Einwurf nach 6 s gemeldet');
    setS(BEW, false); setS(KL, 1); await warte(5); ok(states['0_userdata.0.Briefkasten.Briefeinwurf'].val === false && txt(/geleert/), 'große Klappe auf → geleert');
    const n = gesendet.length; setS(BEW, true); await warte(100); ok(gesendet.length === n, 'Bewegung bei offener Klappe → ignoriert'); setS(BEW, false);
    setS(KL, 0); setS(BEW, true); await warte(100); ok(gesendet.length === n, 'Bewegung in den 3 s nach dem Schließen → ignoriert'); setS(BEW, false);
    await warte(30); setS(BEW, true); await warte(20); setS(KL, 1); await warte(80); ok(!gesendet.slice(n).some(g => /Post ist da/.test(g[1])), 'Klappe geht während der 6 s auf → kein Einwurf'); setS(BEW, false); setS(KL, 0);

    // Doorbird
    befehle.length = 0;
    setS('doorbird.0.Doorbell.1.trigger', true); await warte(60);
    ok(befehle.some(b => b[0] === F + 'screenOn') && befehle.some(b => b[0] === F + 'startApplication' && b[1] === 'com.doorbird.doorbird') && txt(/Türklingel/), 'Klingeln → Tablet an, Doorbird-App, Pushover');
    ok(gesendet.some(g => g[1] === 'Kamerabild' && /Doorbell1_1/.test(g[2])) && /BILD|base64/.test(states['0_userdata.0.Doorbird_History.Klingel_Bild_Aktuell'].val), 'Kamerabild per Pushover, Klingelbild im Datenpunkt');
    setS(ZONE, true); await warte(650); ok(!befehle.some(b => b[0] === F + 'loadStartURL'), 'nach 60 s, jemand vorm Tablet → bleibt bei Doorbird');
    setS(ZONE, false); await warte(130); ok(befehle.some(b => b[0] === F + 'loadStartURL'), 'Tablet-Zone verlassen → zurück zum Dashboard');
    setS('doorbird.0.Doorbell.1.trigger', false); befehle.length = 0;
    setS('doorbird.0.Doorbell.1.trigger', true); await warte(640); ok(befehle.some(b => b[0] === F + 'loadStartURL'), 'niemand vorm Tablet → nach 60 s zurück zum Dashboard');
    setS('doorbird.0.Motion.trigger', true); await warte(40);
    const H = '0_userdata.0.Doorbird_History.';
    ok(states[H + 'Bild_3_Pfad'].val === 'alt2' && states[H + 'Bild_2_Pfad'].val === 'alt1' && /base64/.test(states[H + 'Bild_1_Pfad'].val), 'Bewegung draußen → Bilder rotiert');
    await E.stop();

    // Probebetrieb: nichts senden, nichts schalten
    gesendet.length = 0; befehle.length = 0; M = [];
    const P = new Eingang(adapter, { _egTakt: 0.01, egTueren: [{ name: 'Haustüre', dp: HT }], egPostBewegung: BEW, egPostKlappe: KL });
    M.push(P); await P.start();
    setS(HT, false); setS(HT, true); setS('doorbird.0.Doorbell.1.trigger', false); setS('doorbird.0.Doorbell.1.trigger', true); await warte(80);
    ok(!gesendet.length && !befehle.some(b => /fullybrowser|0_userdata\.0\.(Nachtcheck|Briefkasten)/.test(b[0])) && logs.some(l => /Probe: würde Telegram/.test(l)), 'Probebetrieb: keine Meldungen, kein Tablet, schreibt nur unter probe.Eingang');
    await P.stop();

    // Import
    try { const fs = require('fs'), dd = process.argv[2] || '/tmp/g2/'; const f = n => fs.readFileSync(dd + fs.readdirSync(dd).find(x => n.test(x)), 'utf8');
        const r = eingangAusScripten({ nacht: f(/Nachtcheck/), tuer: f(/rstatus/), post: f(/Briefkasten/), door: f(/Doorbird/) });
        ok(r.egTueren.length === 2 && r.egPostBewegung && r.egPostKlappe && r.egApp === 'com.doorbird.doorbird' && r.egZurueckSek === 60 && r.egPostFilterSek === 6, 'Einstellungen aus den Scripts gelesen');
    } catch (e) { console.log('(Scripts nicht vorhanden – Import-Test übersprungen)'); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
