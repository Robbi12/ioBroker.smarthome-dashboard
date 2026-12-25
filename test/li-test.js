// Testet lib/licht.js – Zeiten verkürzt (Takt 0.01: 90 s → 900 ms, 0,8 s → 8 ms, 120 s → 1,2 s)
const { Licht, lichtAusScripten, aktionLesen } = require('../lib/licht');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, logs = [], befehle = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [], echo = true;
const setS = (id, val, ack = true, from = 'system.adapter.x.0') => { states[id] = { val, ack, ts: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { befehle.push([id, val, !!ack]); setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0');
        if (!ack && echo) setTimeout(() => setS(id, val, true, 'system.adapter.geraet.0'), 3); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const hat = (id, v) => befehle.some(b => b[0] === id && (v === undefined || b[1] === v));
const NC = '0_userdata.0.Nachtcheck', BM = 'z.badmelder.occupancy', BL = 'shelly.bad.lights.Switch', WM = 'z.wcmelder.presence', WL = 'z.wclicht', WX = 'z.wclux.illuminance', WS = 'shelly.wc.Input1.Status';
(async () => {
    ok(aktionLesen('a.b = toggle; nur wenn x.y >= 5; nach 2 min c.d = 25; e.f := \'STOP\'; rollo z.r 90; quatsch').map(b => b.art).join(',') === 'setzen,wenn,setzen,status,rollo,fehler', 'Aktionstext wird gelesen');
    setS(NC, false); setS(BM, false); setS(BL, false); setS(WM, false); setS(WL + '.state', false); setS(WL + '.brightness', 100); setS(WX, 500); setS(WS, false);
    const T = 'z.taster.', K = 'z.kueche.', ZR = 'z.badrollo', SR = 'shelly.0.aussen.Cover0';
    ['press_3', 'release_3', 'press_1_and_3', 'release_1_and_3', 'on', 'brightness_up_click'].forEach(x => setS(T + x, false)); setS(K + 'on', false);
    setS('l.1.state', false); setS('l.2.state', true); setS('scene.0.Alles.aus', false); setS('0_userdata.0.Markise.Volant', false); setS('m.Cover0.Close', false);
    setS(ZR + '.position', 50); setS(ZR + '.state', ''); setS(SR + '.Position', 50); setS(SR + '.Status', 'stopped'); setS(SR + '.TargetPosition', 50); setS(SR + '.Stop', false);
    setS('0_userdata.0.Bad.Rollo', false); setS('d.dim.brightness', 25); setS('d.dim.Switch', false); setS('stehlampe.brightness', 10); setS('stehlampe.state', false);
    const L = new Licht(adapter, { liProbe: false, _liTakt: 0.01,
        liBewegung: [{ name: 'Bad', melder: BM, licht: BL, nachlaufSek: 90, nacht: true, sperre: true },
            { name: 'WC', melder: WM, licht: WL + '.state', hellDp: WL + '.brightness', hell: 40, nachlaufSek: 5, nacht: true, luxDp: WX, luxGrenze: 150, schalter: WS, schalterHell: 90, sperre: false }],
        liTaster: [
            { name: 'Alles aus', taste: T + 'on', aktion: 'scene.0.Alles.aus = true; nur wenn 0_userdata.0.Markise.Volant = true; m.Cover0.Close = true' },
            { name: 'T3 kurz', taste: T + 'press_3', los: T + 'release_3', art: 'kurz', aktion: 'l.1.state = toggle' },
            { name: 'T3 lang', taste: T + 'press_3', los: T + 'release_3', art: 'lang', aktion: 'l.1.state = toggle; l.2.state = toggle' },
            { name: 'Orientierung', taste: T + 'brightness_up_click', aktion: 'nur wenn ' + NC + ' = true; d.dim.brightness = 10; d.dim.Switch = true; nach 120 s d.dim.Switch = false; nach 120 s d.dim.brightness = 25' },
            { name: 'Rollo innen hoch', taste: T + 'press_1_and_3', wert: 'true|single', aktion: 'rollo ' + ZR + ' 90' },
            { name: 'Außenrollo', taste: K + 'on', aktion: 'rollo ' + SR + ' 100' },
            { name: 'Knopf aus', taste: '0_userdata.0.Bad.Rollo', wert: 'false', befehl: true, aktion: ZR + '.position = 30' },
            { name: 'Rollo oben → Knopf', taste: ZR + '.position', wert: '>=90', aktion: '0_userdata.0.Bad.Rollo := true' },
            { name: 'Helligkeit → an', taste: 'stehlampe.brightness', wert: '*', aktion: 'stehlampe.state = true' },
            { name: 'kaputt', taste: T + 'on', aktion: 'Hallo Welt' }] });
    M.push(L); ok(await L.start(), 'Start');
    ok(logs.some(l => /Befehl nicht verstanden – „Hallo Welt“/.test(l)), 'falscher Befehl wird beim Start gemeldet');

    // Bewegungslicht Bad
    setS(BM, true); await warte(10); ok(!hat(BL), 'Bad: Bewegung am Tag → kein Licht');
    setS(BM, false); setS(NC, true); setS(BM, true); await warte(10); ok(states[BL].val === true, 'Bad: Bewegung nachts → Licht an');
    setS(BM, false); await warte(500); ok(states[BL].val === true, 'Bad: nach 45 s noch an'); await warte(500); ok(states[BL].val === false, 'Bad: nach 90 s ohne Bewegung aus');
    await warte(40); setS(BL, true, true, 'system.adapter.shelly.0'); await warte(5); ok(logs.some(l => /Bad: von Hand eingeschaltet/.test(l)), 'Bad: von Hand an → Melder gesperrt');
    setS(BM, true); setS(BM, false); await warte(1000); ok(states[BL].val === true, 'Bad: gesperrt → bleibt an trotz Nachlauf');
    setS(BL, false, true, 'system.adapter.shelly.0'); await warte(5); befehle.length = 0; setS(BM, true); await warte(10); ok(hat(BL, true), 'Bad: Licht aus → Melder wieder frei');
    setS(BM, false); await warte(950);

    // WC
    setS(NC, false); befehle.length = 0; setS(WM, true); await warte(10); ok(!hat(WL + '.state'), 'WC: Tag und hell → kein Licht');
    setS(WM, false); setS(WX, 80); setS(WM, true); await warte(10); ok(states[WL + '.state'].val === true && states[WL + '.brightness'].val === 40, 'WC: dunkel → Licht 40 %');
    setS(WS, true); await warte(10); ok(states[WL + '.brightness'].val === 90, 'WC: Wandschalter an → 90 %');
    setS(WM, false); await warte(100); ok(states[WL + '.state'].val === true, 'WC: Wandschalter an → Melder schaltet nicht aus');
    setS(WS, false); await warte(10); ok(states[WL + '.state'].val === false, 'WC: Wandschalter aus → Licht aus');

    // Druck-Regel mit Bedingung
    befehle.length = 0; setS(T + 'on', true); await warte(10);
    ok(hat('scene.0.Alles.aus', true) && !hat('m.Cover0.Close'), 'Alles aus: Szene ja, Markise nicht (Volant false)');
    setS('0_userdata.0.Markise.Volant', true); setS(T + 'on', false); setS(T + 'on', true); await warte(10); ok(hat('m.Cover0.Close', true), 'Alles aus: mit Volant → Markise zu');
    // kurz / lang
    befehle.length = 0; setS(T + 'press_3', true); await warte(3); setS(T + 'release_3', true); await warte(20);
    ok(states['l.1.state'].val === true && !hat('l.2.state'), 'Taste 3 kurz → Lampe 1 umgeschaltet');
    setS(T + 'press_3', false); setS(T + 'release_3', false); befehle.length = 0; setS(T + 'press_3', true); await warte(20);
    ok(states['l.1.state'].val === false && states['l.2.state'].val === false, 'Taste 3 lang → beide umgeschaltet (schon beim Halten)');
    setS(T + 'release_3', true); await warte(10); ok(befehle.filter(b => b[0] === 'l.1.state').length === 1, 'Loslassen nach lang → kein zusätzlicher Klick');
    // nach … s, Bedingung Nachtcheck
    befehle.length = 0; setS(T + 'brightness_up_click', true); await warte(10); ok(!hat('d.dim.Switch'), 'Orientierungslicht am Tag → nichts');
    setS(NC, true); setS(T + 'brightness_up_click', false); setS(T + 'brightness_up_click', true); await warte(10); ok(states['d.dim.Switch'].val === true && states['d.dim.brightness'].val === 10, 'Orientierungslicht nachts → 10 % an');
    await warte(600); setS(T + 'brightness_up_click', false); setS(T + 'brightness_up_click', true); await warte(800); ok(states['d.dim.Switch'].val === true, 'nochmal gedrückt → 2 Min von vorn');
    await warte(500); ok(states['d.dim.Switch'].val === false && states['d.dim.brightness'].val === 25, 'nach 2 Min aus, Helligkeit zurück auf 25');
    // Rollo: auf Position, während der Fahrt Stopp
    befehle.length = 0; setS(T + 'press_1_and_3', 'single'); await warte(5); ok(hat(ZR + '.position', 90), 'Zigbee-Rollo: „single“ → auf 90 %');
    setS(T + 'press_1_and_3', true); await warte(5); ok(hat(ZR + '.state', 'STOP'), 'nochmal → Stopp');
    setS(K + 'on', true); await warte(5); ok(hat(SR + '.TargetPosition', 100), 'Shelly-Rollo → TargetPosition 100');
    setS(SR + '.Status', 'opening'); setS(K + 'on', false); setS(K + 'on', true); await warte(5); ok(hat(SR + '.Stop', true), 'Shelly fährt → Stopp');
    // Knopf ↔ Rollo
    befehle.length = 0; setS('0_userdata.0.Bad.Rollo', false, true, 'system.adapter.x.0'); await warte(5); ok(!hat(ZR + '.position'), 'Knopf: bestätigter Wert (ack) → keine Fahrt');
    setS('0_userdata.0.Bad.Rollo', false, false, 'system.adapter.web.0'); await warte(5); ok(hat(ZR + '.position', 30), 'Knopf aus (Befehl) → Rollo 30 %');
    setS(ZR + '.position', 92, true, 'system.adapter.zigbee2mqtt.0'); await warte(5); ok(states['0_userdata.0.Bad.Rollo'].val === true && states['0_userdata.0.Bad.Rollo'].ack, 'Rollo ≥ 90 → Knopf := true (bestätigt)');
    // * = jede Änderung
    befehle.length = 0; setS('stehlampe.brightness', 10); await warte(5); ok(!hat('stehlampe.state'), 'gleiche Helligkeit → nichts');
    setS('stehlampe.brightness', 60); await warte(5); ok(hat('stehlampe.state', true), 'Helligkeit geändert → Lampe an');
    await L.stop();

    // Probebetrieb
    befehle.length = 0; M = [];
    const P = new Licht(adapter, { _liTakt: 0.01, liBewegung: [{ name: 'Bad', melder: BM, licht: BL, nacht: false }], liTaster: [{ name: 'x', taste: T + 'on', aktion: 'l.1.state = toggle' }] });
    M.push(P); await P.start();
    setS(BM, false); setS(BM, true); setS(T + 'on', false); setS(T + 'on', true); await warte(20);
    ok(!befehle.length && logs.some(l => /Probe: würde l\.1\.state/.test(l)), 'Probebetrieb: schaltet nichts');
    await P.stop();

    try { const fs = require('fs'), d = process.argv[2] || '/tmp/g5/', r = f => fs.readFileSync(d + f + '.js', 'utf8');
        const n = lichtAusScripten({ bad: r('Bad_Lichtschaltung'), wc: r('Licht_Toilette'), allesAus: r('Alles_Aus_Schalter'), badRechts: r('Bad_Schalter_rechts'), badLinks: r('Badschalter_links_besser'), badInnen: r('Ikea_Bad_innen'),
            holzDimmer: r('Dimmschalter_Holzwand'), kueche: r('Schalter_Ikea_Küche'), schlaf: r('Schalter_Schlafzimmer'), wzHolz: r('Schalter_Wohnzimmer_Holzwand_rechts'), wzGang: r('Schalter_Wohnzimmer_Gang') });
        const fehler = n.liTaster.filter(t => aktionLesen(t.aktion).some(b => b.art === 'fehler'));
        ok(n.liBewegung.length === 2 && n.liTaster.length === 51 && !fehler.length && n.liTaster.filter(t => t.art === 'kurz').length === 12, 'aus den 11 Scripts: 2 Bewegungslichter, 51 Taster-Regeln, alle Befehle lesbar');
    } catch (e) { console.log('(Scripts nicht vorhanden – Import-Test übersprungen) ' + e.message); }
    console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
