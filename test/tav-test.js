// Testet lib/tavascan.js mit nachgebildetem evcc (MQTT-Datenpunkte) – Zeiten stark verkürzt.
// Aufruf: node test/tav-test.js [Ordner mit den bisherigen Scripts]
const fs = require('fs'), path = require('path');
const { Tavascan, tavascanAusScript } = require('../lib/tavascan');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));

const states = {}, objs = {}, logs = [], tg = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const LP = 'mqtt.1.evcc.loadpoints.1';
const setS = (id, val, ack = true, from = 'system.adapter.mqtt.1') => { const alt = states[id]; states[id] = { val, ack, ts: Date.now(), lc: alt && alt.val === val ? alt.lc : Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
let evccFolgt = true;
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id) && (!type || (objs[id].type || 'state') === type)) r[id] = objs[id]; return r; },
    async getForeignObjectAsync(id) { return objs[id] || null; }, async setForeignObjectAsync(id, o) { objs[id] = o; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) {
        setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0');
        if (evccFolgt && /\.set$/.test(id)) setTimeout(() => setS(id.replace(/\.set$/, ''), val), 2);   // evcc übernimmt
    },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async setObjectNotExistsAsync(id, o) { const f = 'smarthome-dashboard.0.' + id; if (!objs[f]) objs[f] = o; },
    async setStateAsync(id, val, ack) { states['smarthome-dashboard.0.' + id] = { val, ack: !!ack, ts: Date.now(), lc: Date.now() }; },
    async getStateAsync(id) { return states['smarthome-dashboard.0.' + id] || null; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
    sendTo(inst, cmd, msg) { tg.push(msg.text); },
};
const T = 0.001, ALLE = '1,2,3,4,5,6,7,8,9,10,11,12';
const mode = () => states[LP + '.mode'].val, limit = () => states[LP + '.limitSoc'].val;

(async () => {
    setS(LP + '.connected', false); setS(LP + '.mode', 'pv'); setS(LP + '.limitSoc', 90); setS(LP + '.alwaysCharge', 'off'); setS(LP + '.vehicleSoc', 40);
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 80); setS('vw.0.soc', 40);
    objs[LP + '.mode.set'] = { type: 'state', common: { type: 'number' } };
    setS('0_userdata.0.Tavascan.SoC', 40, true, 'system.adapter.javascript.0'); setS('0_userdata.0.Tavascan.EnergieLadesession', 12.345); setS('0_userdata.0.Tavascan.PreisLadesession', 3.2); setS('0_userdata.0.Tavascan.DauerLadesession', '95 Minuten');

    // ===== Probebetrieb =====
    const P = new Tavascan(adapter, { tavProbe: true, tavVwSoc: 'vw.0.soc', tavWinterMonate: ALLE, _tavTakt: T }); M = [P];
    await P.start(); await warte(30);
    ok(logs.some(l => /Probe: würde evcc limitSoc.set auf "100" setzen \(Standby/.test(l)) && mode() === 'pv', 'Probe: Standby nur gemeldet, evcc unverändert');
    setS(LP + '.connected', true); await warte(200);
    ok(logs.some(l => /Probe: würde evcc mode.set auf "now" setzen \(Wachrütteln/.test(l)) && logs.some(l => /Probe: würde per Telegram senden: 🔌/.test(l)), 'Probe: Anstecken → Wachrütteln + Telegram nur gemeldet');
    ok(!tg.length && mode() === 'pv' && objs[LP + '.mode.set'].common.type === 'number', 'Probe: nichts gesendet, nichts korrigiert');
    await P.stop(); setS(LP + '.connected', false);

    // ===== Echtbetrieb =====
    logs.length = 0;
    const L = new Tavascan(adapter, { tavProbe: false, tavVwSoc: 'vw.0.soc', tavWinterMonate: ALLE, _tavTakt: T }); M = [L];
    await L.start(); await warte(30);
    ok(objs[LP + '.mode.set'].common.type === 'string', 'mode.set auf Typ string korrigiert');
    ok(mode() === 'now' && limit() === 100, 'nicht angesteckt → Standby now / 100 %');
    // Anstecken, Winter, 40 % → Wachrütteln, dann Zwangsladung bis 50 %
    setS(LP + '.connected', true); await warte(10);
    ok(tg.some(t => /angesteckt/.test(t)), 'Telegram: angesteckt');
    await warte(150);
    ok(mode() === 'now' && limit() === 50, 'Winter, 40 % → Zwangsladung now / 50 %');
    setS(LP + '.vehicleSoc', 50); await warte(20);
    ok(states['0_userdata.0.Tavascan.SoC'].val === 50 && mode() === 'pv' && limit() === 90, '50 % erreicht → pv, Limit 90 %');
    ok(tg.some(t => /Winter-Reserve 50 % erreicht \(50 %\) – lädt jetzt mit PV-Überschuss weiter bis 90 %/.test(t)) && !tg.some(t => /geladen!/.test(t)), 'Telegram: Winter-Reserve erreicht (aber nicht „geladen“)');
    setS(LP + '.vehicleSoc', 90); await warte(20);
    ok(tg.some(t => /Ladelimit von 90% wurde erreicht/.test(t)), 'Telegram: Limit erreicht');
    // Min+PV und Hysterese
    setS(LP + '.mode', 'minpv'); setS(LP + '.alwaysCharge', 'on'); await warte(5);
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 50); await warte(20);
    ok(mode() === 'pv', 'Hysterese: Speicher 50 % ≤ 55 % → pv');
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 72); await warte(20);
    ok(mode() === 'minpv', 'Hysterese: Speicher 72 % ≥ 70 % → minpv');
    // Vampir-Schutz
    setS(LP + '.mode', 'pv'); setS(LP + '.alwaysCharge', 'off'); await warte(5);
    setS('mqtt.1.evcc.site.battery.devices.1.soc', ''); await warte(20);
    ok(mode() === 'pv' && logs.some(l => /Hausspeicher-Wert ungültig/.test(l)), 'evcc-Störung: leerer Speicherwert wird ignoriert');
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 0); await warte(20); setS('mqtt.1.evcc.site.battery.devices.1.soc', 60); await warte(250);
    ok(mode() === 'pv', 'kurzer Ausreißer auf 0 % → kein Vampir-Schutz');
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 14); await warte(20);
    ok(mode() === 'pv', 'Vampir-Schutz wartet 3 Min auf Bestätigung');
    await warte(250);
    ok(mode() === 'off', 'Vampir-Schutz: Speicher 14 % (bestätigt) → off');
    ok(/Vampir-Schutz: Hausspeicher 14 % – zurück auf PV ab 25 %/.test((states['smarthome-dashboard.0.tavascan.hinweis'] || {}).val || ''), 'Hinweis fürs Dashboard gesetzt');
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 26); await warte(20);
    ok(mode() === 'pv', 'Vampir-Schutz: Speicher 26 % → pv');
    await warte(20); ok(!(states['smarthome-dashboard.0.tavascan.hinweis'] || {}).val, 'Hinweis wieder leer');
    // kurzer evcc-Aussetzer: connected false → true innerhalb 1 Min → sofort Standby, danach vorherige Einstellung zurück
    const limVor = limit();
    setS(LP + '.connected', false); await warte(20);
    ok(mode() === 'off' && limit() === 100, 'Kabel getrennt → sofort off / 100 % (Relais fallen ab)');
    setS(LP + '.connected', true); await warte(100);
    ok(mode() === 'pv' && limit() === limVor && logs.some(l => /nur kurzer Aussetzer/.test(l)), 'kurzer evcc-Aussetzer → vorherige Einstellung (pv / ' + limVor + ' %) wieder hergestellt');
    // Abstecken: evcc setzt seine Standardwerte (pv / 20 %) → sofort wieder off / 100 %
    tg.length = 0; setS(LP + '.connected', false); await warte(10);
    setS(LP + '.mode', 'pv'); setS(LP + '.limitSoc', 20); await warte(60);
    ok(mode() === 'off' && limit() === 100, 'evcc stellt beim Abstecken PV / 20 % ein → nach 3 s wieder off / 100 %');
    await warte(80);
    ok(mode() === 'off' && limit() === 100, 'Abstecken bestätigt → off bleibt bis zur Verzögerung');
    ok(tg.some(t => /ausgesteckt/.test(t)) && states['smarthome-dashboard.0.tavascan.angesteckt'].val === false, 'Telegram schon beim bestätigten Abstecken (nicht erst nach der Verzögerung), „angesteckt“ gemerkt = nein');
    await warte(400);
    ok(tg.some(t => /ausgesteckt[\s\S]*12\.35 kWh[\s\S]*95 Minuten[\s\S]*3\.20 €/.test(t)), 'Telegram: Zusammenfassung mit kWh, Dauer, Kosten');
    ok(mode() === 'now' && limit() === 100, 'Standby now / 100 % für das nächste Anstecken');
    // evcc nimmt den Standby lange nicht an → nach 6 Versuchen Warnung, aber weiter versuchen
    { const orig = adapter.setForeignStateAsync; let n = 0; adapter.setForeignStateAsync = async () => { n++; };
      setS(LP + '.mode', 'off'); L.standby('Test', 1); await warte(400);
      ok(logs.some(l => /versuche es alle 5 Min weiter/.test(l)), 'nach 6 Versuchen Warnung');
      const n1 = n; await warte(400); ok(n > n1, 'versucht es danach weiter');
      adapter.setForeignStateAsync = orig; clearTimeout(L.standbyTimer); L.standby('Test', 1); await warte(20); }
    // evcc stellt zurück → Standby wird wiederholt
    setS(LP + '.mode', 'pv'); await warte(60);
    ok(mode() === 'now', 'evcc stellt zurück → Standby erneut gesetzt');
    // angesteckt, lädt aber nicht: evcc bleibt stehen, VW-Cloud meldet Standverlust → VW-Wert gilt
    L.z.verbunden = true; setS(LP + '.charging', false); setS(LP + '.vehicleSoc', 50); await warte(10); states[LP + '.vehicleSoc'].lc = Date.now() - 3600e3;
    setS('vw.0.soc', 45); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === 45, 'angesteckt ohne Laden: neuerer VW-Wert (45) statt evcc (50)');
    ok(L.autoSoc() === 45, 'autoSoc nimmt den neueren VW-Wert');
    L.uebernehmeEvcc('Test'); await warte(10); ok(states['0_userdata.0.Tavascan.SoC'].val === 45, 'evcc-Übernahme überschreibt den neueren VW-Wert nicht');
    // beim Laden ist evcc maßgeblich
    setS(LP + '.charging', true); setS(LP + '.vehicleSoc', 52); await warte(10); setS('vw.0.soc', 46); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === 52, 'beim Laden zählt evcc, VW-Cloud wird ignoriert');
    setS(LP + '.charging', false);
    // evcc meldet beim Ausstecken bzw. ohne Laden plötzlich 100 % → ignorieren
    L.z.verbundenSeit = Date.now() - 3600e3; L.z.geladenBis = Date.now() - 3600e3;
    const socVor = states['0_userdata.0.Tavascan.SoC'].val;
    setS(LP + '.vehicleSoc', 100); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === socVor, `angesteckt, lädt nicht: evcc springt auf 100 % → ignoriert, bleibt ${socVor} %`);
    const vz = L.z.verbunden; L.z.verbunden = false; setS(LP + '.vehicleSoc', 99); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === socVor, 'ausgesteckt: evcc-Werte werden nicht übernommen');
    L.z.verbunden = vz; setS(LP + '.vehicleSoc', socVor - 1); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === socVor - 1, 'fallender Wert ohne Laden (Standverlust) wird übernommen');
    setS(LP + '.charging', true); setS(LP + '.vehicleSoc', socVor + 5); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === socVor + 5, 'beim Laden steigender Wert wird übernommen');
    setS(LP + '.charging', false); setS(LP + '.vehicleSoc', socVor + 6); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === socVor + 6, 'letzter Wert kurz nach Ladeende wird noch übernommen');
    // Winter: im Stand unter die Reserve gefallen → Zwangsladung (nur wenn Winterzeit)
    if (L.winterzeit()) {
      setS(LP + '.mode', 'pv'); setS(LP + '.limitSoc', 90); Object.assign(L.z, { anlade: false, winter: false, voll: false }); await warte(20);
      setS(LP + '.vehicleSoc', 30); await warte(10);   // evcc kennt einen niedrigeren Wert → Ziel = Reserve
      L.socGeaendert(45); await warte(20);
      ok(mode() === 'now' && limit() === L.c.winterSoc && L.z.winter, 'Standverlust unter Winter-Reserve → Zwangsladung');
      // evcc hängt am alten Wert (50 % vom Ausstecken), VW-Cloud weiß 46 % → evcc hielte das Ziel für erreicht → Ziel 53 %
      setS(LP + '.mode', 'pv'); setS(LP + '.limitSoc', 90); Object.assign(L.z, { anlade: false, winter: false, voll: false }); await warte(20);
      setS(LP + '.vehicleSoc', L.c.winterSoc); await warte(10); L.socGeaendert(L.c.winterSoc - 4); await warte(20);
      ok(mode() === 'now' && limit() === L.c.winterSoc + 3 && L.z.winter, `evcc kennt noch ${L.c.winterSoc} % → Ladeziel ${L.c.winterSoc + 3} %, damit evcc überhaupt lädt`);
      // laufende Winterladung (z. B. nach Neustart): now / Reserve, evcc am alten Wert → Ziel anheben
      L.z.winter = false; setS(LP + '.mode', 'now'); setS(LP + '.limitSoc', L.c.winterSoc); await warte(20); L.socGeaendert(L.c.winterSoc - 4); await warte(20);
      ok(limit() === L.c.winterSoc + 3 && logs.some(l => /hält das Ziel \d+ % für erreicht/.test(l)), 'laufende Winterladung mit veraltetem evcc-Wert → Ziel angehoben');
      // Ende bei der Reserve (eigener Ladestand), nicht erst bei 53 %
      L.z.voll = false; L.socGeaendert(L.c.winterSoc); await warte(20);
      ok(mode() === 'pv' || mode() === 'minpv', 'Reserve erreicht → Winterladung endet trotz höherem evcc-Ziel');
      setS(LP + '.vehicleSoc', 30); await warte(10);
      L.z.winter = false; setS(LP + '.mode', 'pv'); await warte(20); L.socGeaendert(L.c.winterSoc - 2); await warte(20);
      ok(mode() === 'pv', 'nur knapp unter der Reserve → kein Nachladen');
      setS(LP + '.mode', 'off'); await warte(20); L.socGeaendert(40); await warte(20); ok(mode() === 'off' && logs.some(l => /kein Nachladen gestartet \(Modus „Aus“\)/.test(l)), 'Modus „Aus“ wird respektiert und begründet');
      setS(LP + '.mode', 'smart'); L.z.winter = false; await warte(20); L.socGeaendert(45); await warte(20); ok(mode() === 'now', 'auch bei anderem Modus-Namen (smart) → Zwangsladung');
    } else console.log('(Winter-Test übersprungen – keine Winterzeit)');
    L.z.verbunden = false; L.z.winter = false;
    // unterwegs: VW-Cloud
    setS('vw.0.soc', 77); await warte(10);
    ok(states['0_userdata.0.Tavascan.SoC'].val === 77, 'unterwegs: Ladestand aus der VW-Cloud');
    await L.stop();

    // ===== Abstecken während eines Neustarts (Update) =====
    tg.length = 0; logs.length = 0;
    setS(LP + '.connected', true);
    const N1 = new Tavascan(adapter, { tavProbe: false, tavVwSoc: 'vw.0.soc', tavWinterMonate: ALLE, _tavTakt: T }); M = [N1];
    await N1.start(); await warte(20);
    ok(states['smarthome-dashboard.0.tavascan.angesteckt'].val === true, 'Start angesteckt → gemerkt');
    await N1.stop(); M = [];
    setS(LP + '.connected', false);   // Abstecken, während der Adapter neu startet
    tg.length = 0;
    const N2 = new Tavascan(adapter, { tavProbe: false, tavVwSoc: 'vw.0.soc', tavWinterMonate: ALLE, _tavTakt: T }); M = [N2];
    await N2.start(); await warte(80);
    ok(tg.filter(t => /ausgesteckt \(während eines Adapter-Neustarts\)[\s\S]*kWh/.test(t)).length === 1 && states['smarthome-dashboard.0.tavascan.angesteckt'].val === false, 'während Neustart ausgesteckt → Meldung nachgeholt (einmal)');
    await N2.stop();
    tg.length = 0;
    const N3 = new Tavascan(adapter, { tavProbe: false, tavVwSoc: 'vw.0.soc', tavWinterMonate: ALLE, _tavTakt: T }); M = [N3];
    await N3.start(); await warte(80);
    ok(!tg.some(t => /ausgesteckt/.test(t)), 'nächster Neustart, weiter abgesteckt → keine doppelte Meldung');
    await N3.stop();

    // ===== nicht angesteckt: evcc stellt nach Neustart/Stromausfall eigene Werte ein =====
    const N4 = new Tavascan(adapter, { tavProbe: false, tavVwSoc: 'vw.0.soc', tavWinterMonate: ALLE, _tavTakt: T }); M = [N4];
    await N4.start(); await warte(700);   // Standby-Fenster nach dem Start vorbei
    ok(mode() === 'now' && limit() === 100, 'Ausgangslage: Standby now / 100 %');
    setS(LP + '.mode', 'pv'); setS(LP + '.limitSoc', 20); await warte(20);
    ok(mode() === 'pv', 'evcc-Neustart: PV / 20 % steht kurz');
    await warte(120);
    ok(mode() === 'now' && limit() === 100 && logs.some(l => /ohne Auto auf pv \/ 20 %/.test(l)), 'nach 1 Min wieder Standby now / 100 %');
    setS(LP + '.mode.set', 'minpv', false, 'system.adapter.web.0'); setS(LP + '.mode', 'minpv'); await warte(150);
    ok(mode() === 'minpv', 'Wahl von Hand im Standby bleibt stehen');
    await warte(250);   // Handwahl-Sperre (2 Min) vorbei
    setS(LP + '.mode', 'pv'); await warte(120);
    ok(mode() === 'now', 'später wieder evcc-Eigenwert → Standby');
    setS('0_userdata.0.Tavascan.mode_set', 'pv', false, 'system.adapter.web.0'); await warte(2);
    setS(LP + '.mode.set', 'pv', false, 'system.adapter.smarthome-dashboard.0'); setS(LP + '.mode', 'pv'); await warte(150);
    ok(mode() === 'pv', 'Wahl übers Dashboard (Tunnel) bleibt stehen');
    await N4.stop();

    const dir = process.argv[2];
    if (dir) {
        const n = tavascanAusScript(fs.readFileSync(path.join(dir, 'Tavascan_Ladesteuerung.js'), 'utf8'));
        console.log(JSON.stringify(n));
        ok(n.tavAusWinter === 55 && n.tavAnWinter === 70 && n.tavAusSommer === 40 && n.tavAnSommer === 55 && n.tavVampirAus === 15 && n.tavVampirAn === 25, 'aus Script: Hysterese und Vampir-Schutz');
        ok(n.tavWinterMonate === '11, 12, 1, 2, 3' && n.tavPrefix === '0_userdata.0.Tavascan' && n.tavLadepunkt === 1 && !!n.tavVwSoc, 'aus Script: Wintermonate, Ordner, Ladepunkt, VW-Datenpunkt');
    }
    console.log('\n' + logs.join('\n'));
    process.exit(0);
})();
