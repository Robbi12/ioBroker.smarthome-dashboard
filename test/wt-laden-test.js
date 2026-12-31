'use strict';
// Wandtablet: Laden 20–80 % – auch wenn der Shelly noch keinen Wert hat; Warnung, wenn der Stecker an ist, der Akku aber nicht lädt
const { Wandtablet } = require('../lib/wandtablet');
const F = 'fullybrowser.0.Tablet_Panel', L = 'shelly.1.lader.Relay0.Switch', gesendet = [], logs = [], states = {};
const adapter = { namespace: 'smarthome-dashboard.0', log: { info: t => logs.push(t), warn: t => logs.push('W ' + t), debug: () => {}, error: () => {} },
    getForeignObjectsAsync: async () => ({}), getForeignStatesAsync: async () => ({}), subscribeForeignStates: () => {}, unsubscribeForeignStates: () => {},
    setForeignObjectNotExistsAsync: async () => {}, setForeignStateAsync: async (id, v) => { gesendet.push([id, v]); states[id] = v; } };
let fehler = 0; const ok = (b, t) => { console.log((b ? 'ok  ' : 'FEHLER ') + t); if (!b) fehler++; };
(async () => {
    const W = new Wandtablet(adapter, { wtProbe: false, wtZoneAn: false, wtWachAn: false, wtAppsAn: false, wtLadeAn: true, wtLader: L, wtFully: F, wtLadeAb: 20, wtLadeBis: 80 });
    W.val = id => states[id];
    W.schalte = (id, v) => { gesendet.push([id, v]); states[id] = v; };
    W.akku(8); ok(gesendet.some(g => g[0] === L && g[1] === true), 'Akku 8 %, Shelly ohne Wert → Ladestecker an');
    gesendet.length = 0; W.akku(15); ok(!gesendet.length, 'schon an → nichts doppelt schalten');
    W.z.ladeSeit.ts = Date.now() - 31 * 60000; W.akku(12); ok(logs.some(l => /^W .*lädt aber nicht \(15 % → 12 %/.test(l)), 'Stecker 30 Min an, Akku fällt → Warnung');
    W.akku(81); ok(gesendet.some(g => g[0] === L && g[1] === false), 'Akku 81 % → Ladestecker aus');
    states[L] = 'false'; gesendet.length = 0; W.akku(19); ok(gesendet.some(g => g[1] === true), 'Shelly meldet „false“ als Text → trotzdem an');
    states[L] = false; states[F + '.Info.batteryLevel'] = 32; gesendet.length = 0; W.vorSchlafLaden(); ok(gesendet.some(g => g[0] === L && g[1] === true), 'vor dem Tiefschlaf bei 32 % (≤ 20 + 15) → schon laden');
    states[L] = false; states[F + '.Info.batteryLevel'] = 50; gesendet.length = 0; W.vorSchlafLaden(); ok(!gesendet.length, 'bei 50 % vor dem Tiefschlaf → nicht laden');
    console.log(fehler ? `${fehler} FEHLER` : 'alle Tests ok'); process.exit(fehler ? 1 : 0);
})();
