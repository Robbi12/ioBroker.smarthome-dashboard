// Testet lib/systemzustand.js (Takt 0.001: 1 Min → 60 ms). Namen erfunden.
const { Systemzustand } = require('../lib/systemzustand');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const ok = (b, m) => { if (!b) fail(m); console.log('ok – ' + m); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const states = {}, objs = {}, own = {};
const match = (pat, id) => new RegExp('^' + pat.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$').test(id);
const setS = (id, val, ts = Date.now()) => { states[id] = { val, ack: true, ts }; };
const adapter = { namespace: 'smarthome-dashboard.0', log: { info() {}, warn: m => console.log('WARN', m), error() {} },
    async getForeignObjectsAsync(p, t) { const r = {}; for (const id in objs) if (match(p, id) && (!t || objs[id].type === t)) r[id] = objs[id]; return r; },
    async getForeignStatesAsync(p) { const r = {}; for (const id in states) if (match(p, id)) r[id] = states[id]; return r; },
    async getForeignStateAsync(id) { return states[id] || null; },
    async setObjectNotExistsAsync() {}, async setStateAsync(id, v) { own[id] = v; }, async getStateAsync(id) { return id in own ? { val: own[id] } : null; }, subscribeStates() {} };
(async () => {
    objs['system.adapter.doorbird.0'] = { type: 'instance', common: { enabled: true, mode: 'daemon' } }; setS('system.adapter.doorbird.0.alive', true); setS('doorbird.0.info.connection', false);
    objs['system.adapter.alt.0'] = { type: 'instance', common: { enabled: false, mode: 'daemon' } }; setS('system.adapter.alt.0.alive', false);
    objs['shelly.0.rollo1'] = { type: 'device', common: { name: 'Rollo Mitte' } }; setS('shelly.0.rollo1.online', false); setS('shelly.0.licht.online', true);
    objs['zigbee2mqtt.0.0xaa'] = { type: 'device', common: { name: 'Schalter Anna' } }; setS('zigbee2mqtt.0.0xaa.available', false);
    setS('shelly.0.ble.aa:bb.receivedBy', '{}', Date.now() - 60 * 3600000); setS('shelly.0.ble.cc:dd.receivedBy', '{}');
    setS('0_userdata.0.Tedee.bridge.isConnected', false); setS('traccar.0.devices.1.last_update', Date.now() - 30 * 3600000);
    const S = new Systemzustand(adapter, { _sysTakt: 0.001, sysIgnorieren: 'zigbee2mqtt.0.0xaa' });
    await S.start(); await S.pruefen();
    let l = JSON.parse(own['system.probleme']);
    ok(l.some(p => p.art === 'ble') && l.some(p => p.art === 'tracker') && l.length === 2, 'sofort nur die „lange still“-Meldungen (Bluetooth 60 h, Tracker 30 h): ' + l.map(p => p.text).join(' | '));
    await warte(700); await S.pruefen(); l = JSON.parse(own['system.probleme']);
    const t = l.map(p => p.text).join(' | ');
    ok(/doorbird\.0: keine Verbindung/.test(t) && /Shelly „Rollo Mitte“ offline/.test(t) && /Tedee-Bridge/.test(t) && !/alt\.0/.test(t) && !/Schalter Anna/.test(t) && !/cc:dd/.test(JSON.stringify(l)), 'nach der Wartezeit: Doorbird, Shelly, Tedee – ausgeschaltete Instanz und Ignoriertes fehlen: ' + t);
    ok(own['system.anzahl'] === l.length && l.length === 5, 'Anzahl ' + own['system.anzahl']);
    setS('shelly.0.rollo1.online', true); setS('0_userdata.0.Tedee.bridge.isConnected', true); await S.pruefen(); l = JSON.parse(own['system.probleme']);
    ok(l.length === 3 && !/Rollo|Tedee/.test(JSON.stringify(l)), 'wieder online → verschwindet aus der Liste');
    // „Ausblenden“ aus dem Dashboard
    const doorId = l.find(p => /doorbird/.test(p.text)).id;
    S.stateChange('smarthome-dashboard.0.system.ausgeblendet', { val: JSON.stringify([{ id: doorId, text: 'Doorbird' }]), ack: false });
    await warte(50); l = JSON.parse(own['system.probleme']);
    ok(l.length === 2 && !/doorbird/.test(JSON.stringify(l)) && own['system.anzahl'] === 2, 'ausgeblendet → nicht mehr in Liste und Anzahl');
    S.stateChange('smarthome-dashboard.0.system.ausgeblendet', { val: '[]', ack: false }); await warte(50); await S.pruefen();
    ok(/doorbird/.test(own['system.probleme']), 'wieder anzeigen → erscheint wieder');
    // Neustart: Zigbee-Gerät ist seit 1 Std weg (lc) → erscheint sofort, nicht erst nach der Wartezeit
    objs['zigbee2mqtt.0.0xbb'] = { type: 'device', common: { name: 'Rollo Cara' } }; states['zigbee2mqtt.0.0xbb.available'] = { val: false, ack: true, ts: Date.now(), lc: Date.now() - 3600000 };
    const S2 = new Systemzustand(adapter, { _sysTakt: 0.001, sysIgnorieren: 'zigbee2mqtt.0.0xaa' }); await S2.start(); await S2.pruefen();
    ok(/Rollo Cara/.test(own['system.probleme']), 'nach Neustart sofort da, weil schon lange nicht erreichbar');
    // „available“ hängt auf false, aber das Gerät schickt danach noch Werte → nicht anzeigen
    objs['zigbee2mqtt.0.0xcc'] = { type: 'device', common: { name: 'Fühler Ben' } };
    states['zigbee2mqtt.0.0xcc.available'] = { val: false, ack: true, ts: Date.now() - 7200000, lc: Date.now() - 7200000 };
    states['zigbee2mqtt.0.0xcc.temperature'] = { val: 21.5, ack: true, ts: Date.now() - 60000, lc: Date.now() - 60000 };
    await S2.pruefen();
    ok(!/Fühler Ben/.test(own['system.probleme']) && /Rollo Cara/.test(own['system.probleme']), 'hängendes „available“ mit frischen Werten wird nicht gemeldet');
    // tado: Batterie schwach bei einem von mehreren Geräten im Raum
    states['tado.0.123.Rooms.7.name'] = { val: 'Bad', ack: true, ts: Date.now() };
    states['tado.0.123.Rooms.7.devices.RU0000000001.batteryState'] = { val: 'NORMAL', ack: true, ts: Date.now(), lc: Date.now() };
    states['tado.0.123.Rooms.7.devices.VA0000000002.batteryState'] = { val: 'LOW', ack: true, ts: Date.now(), lc: Date.now() - 3600000 };
    states['tado.0.123.Rooms.7.devices.VA0000000002.deviceType'] = { val: 'VA02', ack: true, ts: Date.now() };
    await S2.pruefen();
    ok(/tado „Bad“: Batterie schwach \(Heizkörperthermostat VA0000000002\)/.test(own['system.probleme']) && !/RU0000000001/.test(own['system.probleme']), 'tado: Batterie schwach (zweites Gerät im Raum) wird gemeldet');
    states['tado.0.123.Rooms.7.devices.VA0000000002.batteryState'].val = 'NORMAL'; await S2.pruefen();
    ok(!/tado/.test(own['system.probleme']), 'Batterie getauscht → Meldung weg');
    await S2.stop();
    await S.stop(); console.log('alle Tests ok'); process.exit(0);
})().catch(e => fail(e.stack));
