// Testet lib/haushalt.js: Waschmaschine, Trockner (Knitterschutz), Waschküche-HTML, Spülmaschine, Diagnose.
// Aufruf: node test/hh-test.js [Ordner mit den bisherigen Scripts]
const fs = require('fs'), path = require('path');
const { Basis } = require('../lib/basis');
const { Haushalt, haushaltAusScripten } = require('../lib/haushalt');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
Basis.prototype.minutenTakt = function () {};

const states = {}, objs = {}, logs = [];
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.test.0') => { states[id] = { val, ack, ts: Date.now(), lc: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p, type) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async extendForeignObjectAsync() {},
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const WMP = 'zigbee2mqtt.0.wm.load_power', TRP = 'zigbee2mqtt.0.tr.load_power', AL = 'alexa2.0.Echo.Commands.speak', SP = 'homeconnect.0.SPUELI';
const PR = 'smarthome-dashboard.0.probe.Haushalt';
const cfg = (probe) => ({ haushaltProbe: probe, hhAlexa: AL, hhAutoAusMin: 0.012, wmPower: WMP, wmEnergy: 'zigbee2mqtt.0.wm.energy', wmWarteMin: 0.002, trPower: TRP, trWarteMin: 0.002,
    hhWwTemp: 'mqtt.1.vito.ww_temperatur', hhWwSommer: '0_userdata.0.Warmwasser.Sommerzeit', hhWwPumpe: 'mqtt.1.vito.ww_speicherladepumpe', spGeraet: SP });

(async () => {
    // Stand der Scripts
    setS('0_userdata.0.Waschmaschine.Waschmaschine', false); setS('0_userdata.0.Waschmaschine.Auszuraeumen', false);
    setS('0_userdata.0.Trockner.Trockner', false); setS('0_userdata.0.Trockner.Auszuraeumen', false);
    setS(WMP, 0); setS(TRP, 0); setS('mqtt.1.vito.ww_temperatur', 51.27); setS('0_userdata.0.Warmwasser.Sommerzeit', false); setS('mqtt.1.vito.ww_speicherladepumpe', 'on');
    setS(SP + '.status.BSH_Common_Status_OperationState', 'BSH.Common.EnumType.OperationState.Ready'); setS(SP + '.status.BSH_Common_Status_DoorState', 'BSH.Common.EnumType.DoorState.Closed');
    setS(SP + '.programs.active.options.BSH_Common_Option_RemainingProgramTime', 0);

    // ---- Probebetrieb ----
    let H = new Haushalt(adapter, cfg(true)); M = [H];
    ok(await H.start(), 'Start im Probebetrieb');
    await warte(400);
    ok(/Waschküche bereit/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val) && /51\.3 °C/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val) && /Läuft/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val), 'HTML „Waschküche bereit“ mit Warmwasser und Pumpe');
    setS(WMP, 450); await warte(50);
    ok(states[PR + '.Waschmaschine.Waschmaschine'].val === true && states['0_userdata.0.Waschmaschine.Waschmaschine'].val === false, 'Waschmaschine startet (nur im Probe-Ordner)');
    await warte(1150);
    ok(states[PR + '.Waschmaschine.Laufzeit'].val >= 2, 'Laufzeit zählt sekundenweise: ' + states[PR + '.Waschmaschine.Laufzeit'].val);
    setS('zigbee2mqtt.0.wm.energy', 123.456); await warte(400);
    ok(states[PR + '.Waschmaschine.Gesamtverbrauch'].val === 'Gesamt: 123.5 kWh', 'Gesamtverbrauch-Text');
    ok(/Waschmaschine/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val) && /450W/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val) && /123\.5 kWh/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val), 'HTML zeigt laufende Waschmaschine');
    setS(WMP, 2); await warte(40); setS(WMP, 300); await warte(200);
    ok(states[PR + '.Waschmaschine.Waschmaschine'].val === true && logs.some(l => /arbeitet weiter/.test(l)), 'kurze Pause bricht den Ende-Timer ab');
    setS(WMP, 1); await warte(300);
    ok(states[PR + '.Waschmaschine.Waschmaschine'].val === false && states[PR + '.Waschmaschine.Auszuraeumen'].val === true, 'Waschmaschine fertig → auszuräumen');
    ok(!states[AL] && logs.some(l => /Probe: würde über Alexa sagen „Die Waschmaschine ist fertig.“/.test(l)), 'im Probebetrieb keine Alexa-Ansage');
    await warte(400);
    ok(/Fertig! Ausräumen/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val) && /8087\/set\/0_userdata\.0\.Waschmaschine\.Auszuraeumen\?value=false/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val), 'HTML „Fertig! Ausräumen“ mit Klick');
    setS('0_userdata.0.Waschmaschine.Auszuraeumen', true, true, 'system.adapter.javascript.0'); await warte(20);
    setS('0_userdata.0.Waschmaschine.Auszuraeumen', false, false, 'system.adapter.simple-api.0'); await warte(50);
    ok(states[PR + '.Waschmaschine.Auszuraeumen'].val === false && states[PR + '.Waschmaschine.Laufzeit'].val === 0, 'Klick in Jarvis (Script-Datenpunkt) räumt auch im Probebetrieb aus');

    // Trockner: Knitterschutz
    setS(TRP, 600); await warte(30);
    ok(states[PR + '.Trockner.Trockner'].val === true, 'Trockner startet');
    setS(TRP, 10); await warte(30); setS(TRP, 120); await warte(30);
    ok(logs.some(l => /Knitterschutz-Spitze \(120 W\)/.test(l)), 'Knitterschutz-Spitze lässt den Ende-Timer laufen');
    await warte(200);
    ok(states[PR + '.Trockner.Auszuraeumen'].val === true && states[PR + '.Trockner.Trockner'].val === false, 'Trockner fertig trotz Knitterschutz');
    setS(TRP, 150); await warte(30);
    ok(states[PR + '.Trockner.Trockner'].val === false, 'nach „fertig“ werden Leistungsspitzen ignoriert');
    await warte(800);
    ok(states[PR + '.Trockner.Auszuraeumen'].val === false && logs.some(l => /Trockner: .* gilt als ausgeräumt/.test(l)), 'nach der Zeit automatisch ausgeräumt');
    ok(states[PR + '.Waschkueche_Diagnose.Trockner_Spitze_Watt'].val === 600 || logs.some(l => /Diagnose Trockner: letzter Lauf max 600 W/.test(l)), 'Diagnose merkt die Spitze');

    // Spülmaschine
    setS(SP + '.programs.active.options.BSH_Common_Option_RemainingProgramTime', 3600);
    setS(SP + '.status.BSH_Common_Status_OperationState', 'BSH.Common.EnumType.OperationState.Run'); await warte(30);
    ok(states[PR + '.Spülmaschine.Spülmaschine'].val === 60 && /^Startet\.\.\. \| ⏱️ 60m$/.test(states[PR + '.Spülmaschine.Fortschritt_Prozent'].val), 'Spülmaschine startet: ' + states[PR + '.Spülmaschine.Fortschritt_Prozent'].val);
    setS(SP + '.programs.active.options.BSH_Common_Option_RemainingProgramTime', 1800); await warte(30);
    ok(states[PR + '.Spülmaschine.Fortschritt_Prozent'].val === '⏱️ 30m | ■■■■■■■■□□□□□□□ (50%)', 'Spülmaschine Fortschritt: ' + states[PR + '.Spülmaschine.Fortschritt_Prozent'].val);
    setS(SP + '.status.BSH_Common_Status_DoorState', 'BSH.Common.EnumType.DoorState.Open'); await warte(30);
    ok(/\| OFFEN$/.test(states[PR + '.Spülmaschine.Fortschritt_Prozent'].val), 'Tür offen während des Laufs');
    setS(SP + '.status.BSH_Common_Status_OperationState', 'BSH.Common.EnumType.OperationState.Finished'); await warte(30);
    ok(states[PR + '.Spülmaschine.Fortschritt_Prozent'].val === 'Tür: Offen' && states[PR + '.Spülmaschine.Spülmaschine'].val === 0, 'Spülmaschine fertig → Türstatus');
    await H.stop();

    // ---- Echtbetrieb ----
    H = new Haushalt(adapter, cfg(false)); M = [H];
    ok(await H.start(), 'Start im Echtbetrieb');
    setS(WMP, 500); await warte(30); setS(WMP, 0); await warte(300);
    ok(states['0_userdata.0.Waschmaschine.Auszuraeumen'].val === true && states[AL] && states[AL].val === 'Die Waschmaschine ist fertig.' && states[AL].ack === false, 'Echtbetrieb: Script-Datenpunkte und Alexa-Ansage');
    setS('0_userdata.0.Waschmaschine.Auszuraeumen', false, false, 'system.adapter.simple-api.0'); await warte(50);
    ok(states['0_userdata.0.Waschmaschine.Betriebszeit'].val === 0, 'Echtbetrieb: Klick „ausgeräumt“ nullt die Zähler');
    await H.stop();

    // ---- Waschampel ----
    {
        const echt = Date.now, heute10 = new Date(); heute10.setHours(10, 0, 0, 0);
        const T = (d, h) => { const x = new Date(heute10.getTime() + d * 864e5); x.setHours(Math.floor(h), (h % 1) * 60, 0, 0); return x.toLocaleDateString('sv-SE') + ' ' + x.toTimeString().slice(0, 8); };
        const watts = {}; for (let h = 7; h <= 18; h += 0.5) { watts[T(0, h)] = Math.round(Math.max(0, Math.sin((h - 7) / 11 * Math.PI)) * 5000); watts[T(1, h)] = Math.round(Math.max(0, Math.sin((h - 7) / 11 * Math.PI)) * 4000); }
        setS('0_userdata.0.Solar.Prognose', JSON.stringify({ watts, heute: 31.2, morgen: 24.8 }));
        setS('e3dc-rscp.0.EMS.POWER_GRID', -2500); setS('e3dc-rscp.0.EMS.POWER_BAT', 700); setS('e3dc-rscp.0.EMS.BAT_SOC', 85); setS('0_userdata.0.Wasser.Heute', 240);
        H = new Haushalt(adapter, Object.assign(cfg(true), { hhAutoAusMin: 60 })); M = [H]; await H.start();
        Date.now = () => heute10.getTime();
        let h = H.ampelHtml();
        ok(/Jetzt waschen/.test(h) && /3,2 kW frei · 🔋 85 %/.test(h) && /Sonne reicht bis ca\./.test(h) && /💧 240 l · 🚿 51,3 °C/.test(h), 'Ampel grün: Überschuss jetzt');
        setS('e3dc-rscp.0.EMS.POWER_GRID', 300); setS('e3dc-rscp.0.EMS.POWER_BAT', 0); setS('e3dc-rscp.0.EMS.BAT_SOC', 40);
        Date.now = () => heute10.getTime() - 2 * 3600e3;   // 8 Uhr
        h = H.ampelHtml();
        ok(/Besser ab [\d:]+ Uhr/.test(h) && /beste Zeit [\d:]+–[\d:]+ Uhr/.test(h), 'Ampel gelb: später besser – ' + (/Besser ab [\d:]+ Uhr/.exec(h) || [''])[0] + ', ' + (/beste Zeit [\d:–]+ Uhr/.exec(h) || [''])[0]);
        const wenig = {}; for (const [k, w] of Object.entries(watts)) wenig[k] = Math.round(w / 5);
        setS('0_userdata.0.Solar.Prognose', JSON.stringify({ watts: wenig, heute: 6.2, morgen: 5 }));
        h = H.ampelHtml();
        ok(/Heute wenig Sonne/.test(h) && /Prognose 6,2 kWh · Netzstrom/.test(h) && /max\. 1,0 kW um 12 Uhr/.test(h), 'Ampel rot: wenig Sonne');
        setS('0_userdata.0.Solar.Prognose', JSON.stringify({ watts, heute: 31.2, morgen: 24.8 }));
        Date.now = () => heute10.getTime() + 11 * 3600e3;   // 21 Uhr
        h = H.ampelHtml();
        ok(/Morgen ab [\d:]+ Uhr/.test(h) && /morgen 24,8 kWh/.test(h) && !/<line/.test(h), 'abends: Blick auf morgen');
        Date.now = echt;
        // Trockner-Lauf → letzter Lauf und Pflegezähler
        setS(PR + '.Trockner.Pflege_Laeufe', 4);
        setS(TRP, 700); await warte(30); setS(TRP, 5); await warte(250);
        ok(states[PR + '.Trockner.Pflege_Laeufe'].val === 5 && JSON.parse(states[PR + '.Trockner.Letzter_Lauf'].val).ende > 0, 'Trockner-Lauf: Pflegezähler 5, letzter Lauf gemerkt');
        setS(PR + '.Trockner.Auszuraeumen', false, false, 'system.adapter.simple-api.0'); await warte(30);
        Date.now = () => heute10.getTime(); setS('e3dc-rscp.0.EMS.POWER_GRID', -2500); h = H.ampelHtml(); Date.now = echt;
        ok(/Flusensieb reinigen/.test(h) && /8087\/set\/smarthome-dashboard\.0\.probe\.Haushalt\.Trockner\.Pflege_Laeufe\?value=0/.test(h), 'Pflege-Erinnerung mit Antippen zum Zurücksetzen');
        setS(PR + '.Trockner.Pflege_Laeufe', 0, false, 'system.adapter.simple-api.0'); await warte(400);
        ok(/zuletzt heute \d\d:\d\d · 0:00 h/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val) && /Jetzt waschen|Besser|wenig|Morgen/.test(states[PR + '.Waschkueche_Anzeige_HTML'].val), 'nach dem Reinigen: letzter Lauf in der Anzeige');
        fs.writeFileSync('/tmp/wk-ampel.html', states[PR + '.Waschkueche_Anzeige_HTML'].val);
        await H.stop();
    }

    // ---- Übernahme aus den Scripts ----
    const dir = process.argv[2];
    if (dir) {
        const q = {}; for (const [k, f] of [['wm', 'Waschmaschine.js'], ['tr', 'Trockner.js'], ['wk', 'Waschküche.js'], ['sp', 'Spülmaschine.js'], ['diag', 'Hilfsscript.js']]) q[k] = fs.readFileSync(path.join(dir, f), 'utf8');
        const n = haushaltAusScripten(q);
        ok(n.wmPower === 'zigbee2mqtt.0.0x60a423fffe620825.load_power' && n.trNeustartW === 300 && n.wmWarteMin === 7 && n.trWarteMin === 5 && /^alexa2\.0\./.test(n.hhAlexa), 'aus Scripts: Waschmaschine/Trockner');
        ok(n.wmOrdner === '0_userdata.0.Waschmaschine' && n.trOrdner === '0_userdata.0.Trockner' && n.hhHtml === '0_userdata.0.Waschkueche_Anzeige_HTML' && n.hhWwPumpe === 'mqtt.1.vito.ww_speicherladepumpe', 'aus Scripts: Ordner und HTML');
        ok(/^homeconnect\.0\.SIEMENS/.test(n.spGeraet) && n.spOrdner === '0_userdata.0.Spülmaschine' && n.hhDiagMinW === 1.5, 'aus Scripts: Spülmaschine und Diagnose');
    } else console.log('(Script-Übernahme nicht getestet – kein Ordner angegeben)');
    process.exit(0);
})().catch(e => fail(e.stack));
