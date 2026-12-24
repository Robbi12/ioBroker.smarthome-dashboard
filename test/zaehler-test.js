// Testet lib/zaehler.js: Tibber Pulse (SML über HTTP), Wasserzähler, Rundung.
// Aufruf: node test/zaehler-test.js [Ordner mit den bisherigen Scripts]
const http = require('http'), fs = require('fs'), path = require('path');
const { Basis } = require('../lib/basis');
const { Zaehler, zaehlerAusScripten, smlLesen } = require('../lib/zaehler');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const takte = [];
Basis.prototype.minutenTakt = function (fn) { takte.push({ m: this, fn }); };
const tick = (m, d) => takte.filter(t => t.m === m).forEach(t => t.fn(d.getHours(), d.getMinutes(), d.getDay(), d));

// SML-Eintrag: OBIS, Status, Einheit Wh (62 1E), Scaler (52 FF = -1), Wert 8 Byte signed (59)
const eintrag = (obis, wh10) => obis + '0101' + '621e52ff59' + BigInt(wh10).toString(16).padStart(16, '0');
let bezugWh = 6523.40, einspWh = 23144.25, auth = null, anfragen = 0, kaputt = false;
const srv = http.createServer((req, res) => {
    anfragen++; auth = req.headers.authorization;
    if (kaputt) { res.statusCode = 500; return res.end(); }
    const hex = '7607' + eintrag('0100010800ff', Math.round(bezugWh * 10000)) + 'aa' + eintrag('0100020800ff', Math.round(einspWh * 10000));
    res.end(Buffer.from(hex, 'hex'));
});

const states = {}, objs = {}, logs = [], namen = {};
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
let M = [];
const setS = (id, val, ack = true, from = 'system.adapter.test.0') => { states[id] = { val, ack, ts: Date.now(), lc: Date.now(), from }; objs[id] = objs[id] || { type: 'state' };
    M.forEach(m => { if (m.muster.some(p => match(p, id))) m.stateChange(id, states[id]); }); };
const adapter = {
    namespace: 'smarthome-dashboard.0',
    log: { info: m => logs.push(m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} },
    async getForeignObjectsAsync(p) { const r = {}; for (const id in objs) if (match(p, id)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async setForeignStateAsync(id, val, ack) { setS(id, val, !!ack, 'system.adapter.smarthome-dashboard.0'); },
    async setForeignObjectNotExistsAsync(id, o) { if (!objs[id]) objs[id] = o; },
    async extendForeignObjectAsync(id, o) { namen[id] = o.common.name; },
    subscribeForeignStates() {}, unsubscribeForeignStates() {},
};
const PR = 'smarthome-dashboard.0.probe.Zaehler', S = '0_userdata.0.Stromzähler', WQ = 'mqtt.1.Wasserzaehler.main.value', W = '0_userdata.0.Wasser';
const sj = (d => d.getMonth() >= 2 ? d.getFullYear() : d.getFullYear() - 1)(new Date());
const cfg = probe => ({ zaehlerProbe: probe, tibberAktiv: true, tibberIp: '127.0.0.1', _tibberPort: 18097, tibberPass: 'geheim', tibberIntervall: 30,
    wasserAktiv: true, wasserZaehler: WQ, wasserMaxFluss: 1e6, rundAktiv: true, rundQuelle: 'mqtt.1.evcc.site.battery.devices.1.soc' });

srv.listen(18097, async () => {
    ok(JSON.stringify(smlLesen(eintrag('0100010800ff', 65234000) + eintrag('0100020800ff', 231442500))) === '{"consumption":6523.4,"delivery":23144.25}', 'SML-Werte mit Skalierung lesen');
    // Stand der Scripts
    setS(S + '.Stand_01032025_Verbrauch', 6023); setS(S + '.Stand_01032025_Einspeisung', 21144); setS(S + '.Stand_Zaehlerjahr', sj);
    setS(S + '.Jahresverbrauch_Verbrauch', 500.4); setS(S + '.Jahresverbrauch_Einspeisung', 2000.25);
    setS(WQ, 1234.5); setS(W + '.Zaehlerstand_Basis_Tag', 1234.25); setS(W + '.Zaehlerstand_Basis_Woche', 1233.0); setS(W + '.Zaehlerstand_Basis_Monat', 1230.0); setS(W + '.Zaehlerstand_Basis_Jahr', 1100.0);
    setS(W + '.Heute', 250); setS(W + '.Diese_Woche', 1.5);
    setS('mqtt.1.evcc.site.battery.devices.1.soc', 57.6);

    let Z = new Zaehler(adapter, cfg(true)); M = [Z];
    ok(await Z.start(), 'Start im Probebetrieb');
    ok(Z.t.intervall === 60, 'Probebetrieb fragt die Bridge nur jede Minute ab');
    ok(states[PR + '.Stromzähler.Stand_01032025_Verbrauch'].val === 6023 && states[PR + '.Wasser.Zaehlerstand_Basis_Jahr'].val === 1100, 'Stände und Basiswerte vom Script übernommen');
    ok(states[PR + '.E3DC.Batterie_SoC_gerundet'].val === 58, 'Rundung 57,6 → 58');
    await warte(1800);
    ok(auth === 'Basic ' + Buffer.from('admin:geheim').toString('base64'), 'Bridge mit Benutzer/Passwort abgefragt');
    ok(states[PR + '.TibberPulse-test.SML.Import_Total_kw_h'].val === 6523.4 && states[PR + '.TibberPulse-test.SML.Export_Total_kw_h'].val === 23144.25, 'Zählerstände gelesen');
    ok(states[PR + '.Stromzähler.Jahresverbrauch_Verbrauch'].val === 500.4 && states[PR + '.Stromzähler.Jahresverbrauch_Einspeisung'].val === 2000.25, 'Jahreswerte = Stand − Stichtag (wie Script)');
    ok(namen[PR + '.Stromzähler.Stand_01032025_Verbrauch'] === 'Stand 01.03.' + sj + ' Verbrauch', 'Anzeigename mit Zählerjahr');
    ok(!states[S + '.Jahresverbrauch_Verbrauch'].from.includes('smarthome'), 'Script-Datenpunkte bleiben im Probebetrieb unberührt');
    // Wasser
    setS(WQ, 1234.62); await warte(30);
    ok(states[PR + '.Wasser.Heute'].val === 370 && states[PR + '.Wasser.Diese_Woche'].val === 1.62 && states[PR + '.Wasser.Dieses_Jahr'].val === 134.62, 'Wasser: heute 370 l, Woche/Jahr in m³');
    setS(WQ, 1240); await warte(30);
    ok(logs.some(l => /BLOCKIERT/.test(l)) && states[PR + '.Wasser.Heute'].val === 370, 'unplausibler Sprung wird blockiert');
    setS(WQ, 1234.62); await warte(10);
    const mo = new Date(2027, 1, 1, 0, 0);   // Montag, 1. Februar
    tick(Z, mo); await warte(50);
    ok(states[PR + '.Wasser.Gestern'].val === 370 && states[PR + '.Wasser.Heute'].val === 0 && states[PR + '.Wasser.Zaehlerstand_Basis_Tag'].val === 1234.62, 'Mitternacht: Tageswechsel');
    ok(states[PR + '.Wasser.Vorherige_Woche'].val === 1.62 && states[PR + '.Wasser.Diese_Woche'].val === 0 && states[PR + '.Wasser.Vorheriger_Monat'].val === 4.62, 'Montag/Monatserster: Woche und Monat gewechselt');
    ok(states[PR + '.Wasser.Dieses_Jahr'].val === 134.62, 'kein Jahreswechsel am 1. Februar');
    // zweiter Lauf am selben Tag (z. B. Neustart um Mitternacht) darf „Gestern“ nicht mit 0 überschreiben
    await Z.wasserMitternacht(mo); await warte(10);
    ok(states[PR + '.Wasser.Gestern'].val === 370 && logs.some(l => /heute schon erledigt/.test(l)), 'Tageswechsel nur einmal pro Tag');
    // altes Script setzt „Heute“ kurz vorher auf 0 → Adapter lässt „Gestern“ stehen
    setS(PR + '.Wasser.Heute', 0, true, 'system.adapter.javascript.0'); setS(PR + '.Wasser.Gestern', 222, true, 'system.adapter.javascript.0');
    await Z.wasserMitternacht(new Date(2027, 1, 2, 0, 0)); await warte(10);
    ok(states[PR + '.Wasser.Gestern'].val === 222 && logs.some(l => /anderen Script auf 0 gesetzt/.test(l)), 'Reset durch altes Script erkannt – Gestern bleibt');
    // Adapter lief um Mitternacht nicht (Update/Neustart) → Tageswechsel wird beim nächsten Minutentakt nachgeholt
    setS(PR + '.Wasser.Heute', 116); setS(PR + '.Wasser.Gestern', 250); setS(PR + '.Wasser.Zaehlerstand_Basis_Tag', 1234.504); setS(PR + '.Wasser.Letzter_Tageswechsel', '2027-02-02');
    tick(Z, new Date(2027, 1, 3, 0, 26)); await warte(50);
    ok(states[PR + '.Wasser.Gestern'].val === 116 && states[PR + '.Wasser.Heute'].val === 0 && states[PR + '.Wasser.Letzter_Tageswechsel'].val === '2027-02-03' && logs.some(l => /nachgeholt/.test(l)), 'verpasster Tageswechsel um 0:26 nachgeholt');
    const nl = logs.length; tick(Z, new Date(2027, 1, 3, 0, 27)); await warte(20);
    ok(!logs.slice(nl).some(l => /nachgeholt/.test(l)), 'nur einmal nachgeholt');
    // altes Script hat schon gewechselt und das Datum in seinem Format geschrieben → nichts nachholen
    setS(PR + '.Wasser.Heute', 116); setS(PR + '.Wasser.Gestern', 250); setS(PR + '.Wasser.Letzter_Tageswechsel', new Date(2027, 1, 4, 0, 0, 2).toString());
    const nl2 = logs.length; tick(Z, new Date(2027, 1, 4, 0, 31)); await warte(30);
    ok(states[PR + '.Wasser.Gestern'].val === 250 && states[PR + '.Wasser.Heute'].val === 116 && !logs.slice(nl2).some(l => /nachgeholt/.test(l)), 'Datum im Format des alten Scripts erkannt – kein zweiter Wechsel');
    // Fehlablesungen (AI-on-the-Edge)
    Z.w.maxFluss = 30; setS(PR + '.Wasser.Zaehlerstand_Basis_Tag', 365.2); setS(PR + '.Wasser.Heute', 100); Z.wOk = { stand: 365.3, t: Date.now() };
    setS(WQ, 365.2022); await warte(20);
    ok(states[PR + '.Wasser.Heute'].val === 100 && logs.some(l => /Ablesefehler, wird ignoriert/.test(l)), 'Zählerstand rückwärts (Ziffer falsch erkannt) → ignoriert');
    tick(Z, new Date(2027, 1, 5, 0, 0)); await warte(30);
    ok(states[PR + '.Wasser.Zaehlerstand_Basis_Tag'].val === 365.3 && states[PR + '.Wasser.Gestern'].val === 100, 'Tageswechsel nimmt den letzten gültigen Stand, nicht die Fehlablesung');
    setS(WQ, 365.305); await warte(20); ok(states[PR + '.Wasser.Heute'].val === 5, 'danach normal weiter (5 l)');
    setS(WQ, 366.305); await warte(20); ok(states[PR + '.Wasser.Heute'].val === 5 && logs.some(l => /mögliche Fehlablesung/.test(l)), 'Sprung +1000 l in Sekunden → wartet auf Bestätigung');
    setS(WQ, 365.306); await warte(20); ok(states[PR + '.Wasser.Heute'].val === 6, 'nächster Wert normal → Sprung war ein Ablesefehler');
    Z.wOk.t = Date.now() - 10 * 60000; setS(WQ, 365.506); await warte(20); ok(states[PR + '.Wasser.Heute'].val === 206, '+200 l in 10 Min (Badewanne) → sofort übernommen');
    Z.wOk.t = Date.now() - 5 * 60000; setS(WQ, 366.006); await warte(20); ok(states[PR + '.Wasser.Heute'].val === 206, '+500 l in 5 Min → erst prüfen');
    setS(WQ, 366.01); await warte(20); ok(states[PR + '.Wasser.Heute'].val === 710, 'nächster Wert bestätigt → übernommen');
    await Z.stop();

    // Echtbetrieb + Stichtag 01.03.
    bezugWh = 6524.4;
    Z = new Zaehler(adapter, Object.assign(cfg(false), { tibberIntervall: 1 })); M = [Z];
    ok(await Z.start(), 'Start im Echtbetrieb');
    await warte(1800);
    ok(states[S + '.Jahresverbrauch_Verbrauch'].val === 501.4 && states[S + '.Jahresverbrauch_Verbrauch'].from.includes('smarthome'), 'Echtbetrieb schreibt die Script-Datenpunkte');
    Z.t.jahr = sj - 1; await Z.neuesJahr(6524.4, 23144.25);
    ok(states[S + '.Stand_01032025_Verbrauch'].val === 6524.4 && states[S + '.Jahresverbrauch_Verbrauch'].val === 0 && states[S + '.Stand_Zaehlerjahr'].val === sj, 'neues Zählerjahr: Stände gesichert, Jahreswerte 0');
    kaputt = true; const vorher = anfragen; await warte(2500);
    ok(anfragen - vorher <= 2, 'bei Fehlern wartet der Abruf länger (Backoff)');
    await Z.stop();

    const dir = process.argv[2];
    if (dir) {
        const q = { tibber: fs.readFileSync(path.join(dir, 'Tibberlocal_und_Jahreswerte.js'), 'utf8'), wasser: fs.readFileSync(path.join(dir, 'Wasserzähler.js'), 'utf8'), rund: fs.readFileSync(path.join(dir, 'Rundung.js'), 'utf8') };
        const n = zaehlerAusScripten(q);
        ok(n.tibberIp && n.tibberPass && n.tibberUser === 'admin' && n.tibberNode === 1 && n.tibberSml === '0_userdata.0.TibberPulse-test.SML' && n.tibberBasis === '0_userdata.0.Stromzähler', 'aus Scripts: Tibber (mit Passwort)');
        ok(n.tibberStartBezug === 6023 && n.tibberStartEinsp === 21144 && n.tibberIntervall === 30, 'aus Scripts: Startwerte und Intervall');
        ok(n.wasserZaehler === WQ && n.wasserOrdner === W && n.wasserMaxSprung === 1 && n.wasserMaxAbweichung === 0.3, 'aus Scripts: Wasser');
        ok(n.rundQuelle === 'mqtt.1.evcc.site.battery.devices.1.soc' && n.rundZiel === '0_userdata.0.E3DC.Batterie_SoC_gerundet', 'aus Scripts: Rundung');
    } else console.log('(Script-Übernahme nicht getestet – kein Ordner angegeben)');
    srv.close(); process.exit(0);
});
