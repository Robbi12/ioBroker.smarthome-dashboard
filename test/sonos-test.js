// Testet lib/sonos.js mit zwei nachgebildeten Sonos-Lautsprechern (127.0.0.1 und 127.0.0.2, gleicher Port).
// Aufruf: node test/sonos-test.js [Ordner mit den bisherigen Scripts]
const http = require('http'), fs = require('fs'), path = require('path');
const { Sonos, sonosAusScript } = require('../lib/sonos');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const L = { '127.0.0.1': { name: 'Küche', uuid: 'RINCON_A', vol: 30, ts: 'STOPPED', uri: '', coord: 'RINCON_A' }, '127.0.0.2': { name: 'Wohnzimmer', uuid: 'RINCON_B', vol: 30, ts: 'STOPPED', uri: '', coord: 'RINCON_B' } };
const befehle = [];
const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
        const ip = req.socket.localAddress.replace('::ffff:', ''), s = L[ip], a = (/#(\w+)"/.exec(req.headers.soapaction) || [])[1], arg = k => (new RegExp(`<${k}>([^<]*)</${k}>`).exec(b) || [])[1];
        const ok = x => res.end(`<s:Envelope><s:Body><u:${a}Response>${x || ''}</u:${a}Response></s:Body></s:Envelope>`);
        if (/^(Set|Play|Pause|Stop|Next|Previous|Remove|Add|Become|Snapshot)/.test(a)) befehle.push(`${s.name}:${a}${arg('DesiredVolume') ? '=' + arg('DesiredVolume') : ''}`);
        const leiter = Object.values(L).find(x => x.uuid === s.coord);
        switch (a) {
            case 'GetZoneGroupState': {
                const gruppen = {}; for (const [i, x] of Object.entries(L)) (gruppen[x.coord] = gruppen[x.coord] || []).push(`<ZoneGroupMember UUID="${x.uuid}" Location="http://${i}:1400/xml" ZoneName="${x.name}"/>`);
                return ok(`<ZoneGroupState>${esc(Object.entries(gruppen).map(([c, m]) => `<ZoneGroup Coordinator="${c}" ID="x">${m.join('')}</ZoneGroup>`).join(''))}</ZoneGroupState>`);
            }
            case 'Browse': return ok(`<Result>${esc(`<DIDL-Lite><item id="FV:2/1"><dc:title>Bayern 3</dc:title><res>x-sonosapi-stream:s9999</res></item><item id="FV:2/2"><dc:title>Bayern 3</dc:title><res>x-sonosapi-stream:s1234?sid=254</res><r:resMD>meta</r:resMD><upnp:albumArtURI>/getaa?b3</upnp:albumArtURI></item></DIDL-Lite>`)}</Result>`);
            case 'GetTransportInfo': return ok(`<CurrentTransportState>${leiter.ts}</CurrentTransportState>`);
            case 'GetPositionInfo': return ok(`<TrackURI>${esc(leiter.uri)}</TrackURI><RelTime>0:01:00</RelTime><TrackDuration>0:00:00</TrackDuration><TrackMetaData>${esc(leiter.uri ? '<DIDL-Lite><item><r:streamContent>Queen - Bohemian Rhapsody</r:streamContent></item></DIDL-Lite>' : '')}</TrackMetaData>`);
            case 'GetMediaInfo': return ok(`<CurrentURI>${esc(leiter.uri)}</CurrentURI><CurrentURIMetaData>${esc(leiter.uri ? '<DIDL-Lite><item><dc:title>Bayern 3</dc:title></item></DIDL-Lite>' : '')}</CurrentURIMetaData>`);
            case 'GetGroupVolume': return ok(`<CurrentVolume>${leiter.vol}</CurrentVolume>`);
            case 'GetVolume': return ok(`<CurrentVolume>${s.vol}</CurrentVolume>`);
            case 'GetMute': return ok('<CurrentMute>0</CurrentMute>');
            case 'SetVolume': s.vol = +arg('DesiredVolume'); return ok();
            case 'SetAVTransportURI': { const u = arg('CurrentURI'); if (/^x-rincon:/.test(u)) s.coord = u.slice(9); else s.uri = u.replace(/&amp;/g, '&'); return ok(); }
            case 'Play': s.ts = 'PLAYING'; return ok();
            case 'Stop': case 'Pause': s.ts = 'STOPPED'; return ok();
            case 'BecomeCoordinatorOfStandaloneGroup': s.coord = s.uuid; s.ts = 'STOPPED'; return ok();
            default: return ok();
        }
    });
});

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
const B = '0_userdata.0.SonosDirekt', K = '0_userdata.0.Sonos_Lautstärke', AX = 'alexa2.0.Echo-Devices.X.Player.volume';
const cfg = { _sonosPort: 18400, sonosPollMs: 200, _sonosTopoMs: 500, _sonosTakt: 0.05, sonosKnopfIp: '127.0.0.1',
    sonosPlayer: [{ name: 'Küche', ip: '127.0.0.1', alexa: AX }, { name: 'Wohnzimmer', ip: '127.0.0.2' }] };

srv.listen(18400, '0.0.0.0', async () => {
    // ===== Probebetrieb =====
    const P = new Sonos(adapter, Object.assign({ sonosProbe: true }, cfg)); M = [P];
    ok(await P.start(), 'Start im Probebetrieb');
    const PB = 'smarthome-dashboard.0.probe.SonosDirekt.127_0_0_1';
    ok(JSON.parse(states[PB + '.favorites_list_array'].val).length === 1 && states[PB + '.zone_name'].val === 'Küche', 'Probe: Favoriten (doppelter ausgeblendet), Zonenname');
    befehle.length = 0;
    setS(B + '.127_0_0_1.favorites_play', 'Bayern 3', false, 'system.adapter.web.0'); await warte(300);
    ok(!befehle.length && logs.some(l => /Probe: würde Küche: SetAVTransportURI/.test(l)) && logs.some(l => /Probe: würde Küche: Play/.test(l)), 'Probe: Favorit abspielen nur gemeldet, nichts gesendet');
    ok(logs.some(l => /Probe: würde Alexa-Lautstärke/.test(l)) && !states[AX], 'Probe: Alexa-Lautstärke nur gemeldet');
    await P.stop();

    // ===== Echtbetrieb =====
    logs.length = 0; befehle.length = 0;
    const S = new Sonos(adapter, Object.assign({ sonosProbe: false }, cfg)); M = [S];
    ok(await S.start(), 'Start im Echtbetrieb');
    setS(K + '.Ein/Aus', 'Bayern 3', false, 'system.adapter.web.0'); await warte(400);
    ok(befehle.includes('Küche:SetVolume=11') && befehle.includes('Küche:Play') && L['127.0.0.1'].uri.startsWith('x-sonosapi-stream:s1234'), 'Ein/Aus mit Favorit: erst leise (11), dann Bayern 3 (neuester Eintrag) spielen');
    await warte(150);
    ok(states[AX] && states[AX].val === 11 && states[AX].ack === false, 'Alexa im selben Sonos auf 11 nachgezogen');
    await warte(300);
    ok(states[B + '.127_0_0_1.state'].val === 'play' && states[B + '.127_0_0_1.current_artist'].val === 'Queen' && states[B + '.127_0_0_1.current_station'].val === 'Bayern 3', 'Titel/Künstler/Sender aus dem Radiostream');
    ok(states[K + '.Ein/Aus'].val === true && states[K + '.current_title'].val === 'Bayern 3: Bohemian Rhapsody', 'Knopf an, Anzeige „Sender: Titel“');
    ok(/^http:\/\/127\.0\.0\.1:18400\/getaa/.test(states[B + '.127_0_0_1.current_cover'].val), 'Cover vom Favoriten');
    // Wohnzimmer zur Gruppe → Lautstärke angeglichen
    befehle.length = 0;
    setS(B + '.127_0_0_1.add_to_group', '127_0_0_2', false, 'system.adapter.web.0'); await warte(1500);
    ok(L['127.0.0.2'].coord === 'RINCON_A' && states[B + '.127_0_0_1.members'].val === 'Küche,Wohnzimmer' && L['127.0.0.2'].vol === 11, 'Gruppe: Wohnzimmer dazu, Lautstärke auf die der Küche angeglichen');
    ok(states[B + '.127_0_0_1.add_to_group'].val === '', 'Befehlsfeld zurückgesetzt');
    // Stopp → Ansagelautstärke für die ganze Gruppe
    befehle.length = 0;
    setS(B + '.127_0_0_1.stop', true, false, 'system.adapter.web.0'); await warte(600);
    ok(L['127.0.0.1'].vol === 30 && L['127.0.0.2'].vol === 30 && states[AX].val === 30, 'Stopp → beide auf 30, Alexa auch');
    await warte(300);
    ok(states[K + '.current_title'].val === '' && states[K + '.Ein/Aus'].val === false, 'Anzeige geleert, Knopf aus');
    // Start aus der App → schnelle Erkennung, sofort leiser
    befehle.length = 0; L['127.0.0.1'].ts = 'PLAYING'; await warte(800);
    ok(befehle.includes('Küche:SetVolume=11'), 'Start aus der Sonos-App erkannt → leise gestellt');
    // Alexa: per Sprache gestoppt, Merker steht aber noch auf „spielt“ → Start übers Dashboard fragt die Box selbst und stellt 11 ein
    L['127.0.0.1'].ts = 'STOPPED'; L['127.0.0.1'].vol = 30; S.spielt['127.0.0.1'] = true; befehle.length = 0;
    await S.befehl('127.0.0.1', 'play', true);
    ok(befehle.includes('Küche:SetVolume=11') && befehle.indexOf('Küche:SetVolume=11') < befehle.indexOf('Küche:Play'), 'Merker falsch (spielt), Box steht → trotzdem erst auf 11, dann Play');
    // Alexa setzt kurz nach dem Start die alte Lautstärke (30) wieder durch → nach 6 s nachgestellt
    L['127.0.0.1'].vol = 30; befehle.length = 0; await warte(500);
    ok(befehle.includes('Küche:SetVolume=11') && L['127.0.0.1'].vol === 11 && logs.some(l => /nach dem Start Lautstärke 30 statt 11/.test(l)), 'Lautstärke nach dem Start zurückgesetzt → nochmal auf 11');
    // beim Laden eines Favoriten kurz „gestoppt“ (kürzer als 8 s) → nicht auf 30
    befehle.length = 0; L['127.0.0.1'].ts = 'STOPPED'; await warte(120); L['127.0.0.1'].ts = 'PLAYING'; await warte(500);
    ok(!befehle.includes('Küche:SetVolume=30') && S.spielt['127.0.0.1'] === true, 'kurz „gestoppt“ beim Laden → bleibt leise, kein Sprung auf 30');
    // richtig gestoppt → nach 8 s auf 30
    befehle.length = 0; L['127.0.0.1'].ts = 'STOPPED'; await warte(700);
    ok(befehle.includes('Küche:SetVolume=30'), 'echter Stopp (länger als 8 s) → 30');
    L['127.0.0.1'].ts = 'PLAYING'; await warte(500);
    // Aus übers Dashboard → sofort 30 (nicht erst nach 8 s)
    befehle.length = 0; await S.befehl('127.0.0.1', 'stop', true); await warte(30);
    ok(befehle.includes('Küche:SetVolume=30'), 'Stopp übers Dashboard → sofort auf 30');
    L['127.0.0.1'].ts = 'PLAYING'; await warte(500); befehle.length = 0;
    // Wohnzimmer dazunehmen, während die Küche mit 18 spielt → Wohnzimmer vorher auf 18 (nicht mit 30 dazu)
    L['127.0.0.2'].vol = 30; L['127.0.0.1'].vol = 18; befehle.length = 0;
    await S.befehl('127.0.0.1', 'add_to_group', '127_0_0_2');
    ok(befehle.indexOf('Wohnzimmer:SetVolume=18') >= 0 && befehle.indexOf('Wohnzimmer:SetVolume=18') < befehle.indexOf('Wohnzimmer:SetAVTransportURI'), 'dazunehmen: erst auf die Gruppen-Lautstärke (18), dann in die Gruppe');
    await S.befehl('127.0.0.1', 'remove_from_group', '127_0_0_2'); await warte(300); L['127.0.0.1'].ts = 'PLAYING'; await warte(300); befehle.length = 0;
    // läuft schon → keine Änderung
    L['127.0.0.1'].vol = 25; befehle.length = 0; await S.befehl('127.0.0.1', 'play', true); await warte(500);
    ok(!befehle.some(x => /SetVolume/.test(x)), 'läuft schon → Lautstärke bleibt');
    await S.stop();

    const dir = process.argv[2];
    if (dir) {
        const n = sonosAusScript(fs.readFileSync(path.join(dir, 'Sonos_Direkt.js'), 'utf8'));
        ok(n.sonosPlayer.length === 2 && n.sonosPlayer.every(p => p.alexa) && n.sonosVolAn === 11 && n.sonosVolAus === 30 && !!n.sonosKnopfIp && /Sonos_Lautstärke$/.test(n.sonosKnopfPrefix), 'aus Script: 2 Lautsprecher mit Alexa, 11/30, Knopf');
    }
    console.log('\n' + logs.join('\n'));
    srv.close(); process.exit(0);
});
