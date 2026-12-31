'use strict';
// Wandtablet: bei „klingelt“ Bildschirm wecken, solange es klingelt Bewegung melden, danach aufhören
const { Wandtablet } = require('../lib/wandtablet');
const F = 'fullybrowser.0.Tablet_Panel', A = '0_userdata.0.Fritz.anruf.json', gesendet = [];
const objs = { [F + '.Commands.screenOn']: {}, [F + '.Commands.stopScreensaver']: {}, [F + '.Commands.triggerMotion']: {}, [F + '.Commands.screenBrightness']: {}, [F + '.Commands.forceSleep']: {}, [A]: {} };
const adapter = { namespace: 'smarthome-dashboard.0', log: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} },
    getForeignObjectsAsync: async m => { const r = {}; const re = new RegExp('^' + m.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$'); for (const k of Object.keys(objs)) if (re.test(k)) r[k] = objs[k]; return r; },
    getForeignStatesAsync: async () => ({}), subscribeForeignStates: () => {}, unsubscribeForeignStates: () => {},
    setForeignObjectNotExistsAsync: async () => {}, setForeignStateAsync: async (id, v) => { gesendet.push([id.split('.').pop(), v]); } };
let fehler = 0; const ok = (b, t) => { console.log((b ? 'ok  ' : 'FEHLER ') + t); if (!b) fehler++; };
const warte = ms => new Promise(r => setTimeout(r, ms));
(async () => {
    const W = new Wandtablet(adapter, { wtProbe: false, fritzProbe: false, wtZoneAn: false, wtLadeAn: false, wtAppsAn: false, wtWachSek: 0.05 });
    await W.start();
    const st = v => W.stateChange(A, { val: JSON.stringify(v), ack: true, ts: Date.now(), from: 'system.adapter.x' });
    st({ status: 'klingelt', nummer: '0800', seit: 111 }); await warte(20);
    ok(gesendet.some(g => g[0] === 'screenOn') && gesendet.some(g => g[0] === 'stopScreensaver'), 'klingelt → Bildschirm an, Bildschirmschoner aus');
    const n1 = gesendet.filter(g => g[0] === 'triggerMotion').length; await warte(180);
    ok(gesendet.filter(g => g[0] === 'triggerMotion').length > n1 + 1, 'solange es klingelt: Bewegung wiederholt');
    st({ status: 'klingelt', nummer: '0800', seit: 111 }); const s1 = gesendet.filter(g => g[0] === 'screenOn').length; await warte(20);
    ok(gesendet.filter(g => g[0] === 'screenOn').length === s1, 'gleicher Anruf nochmal gemeldet → nicht doppelt wecken');
    st({ status: '' }); await warte(20); const n2 = gesendet.filter(g => g[0] === 'triggerMotion').length; await warte(150);
    ok(gesendet.filter(g => g[0] === 'triggerMotion').length === n2, 'aufgelegt → keine Bewegung mehr');
    await W.stop(); console.log(fehler ? `${fehler} FEHLER` : 'alle Tests ok'); process.exit(fehler ? 1 : 0);
})();
