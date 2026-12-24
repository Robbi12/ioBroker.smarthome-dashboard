// Testet main.js ohne echtes ioBroker: adapter-core wird nachgebildet.
const Module = require('module'), fs = require('fs'), path = require('path'), EventEmitter = require('events');
const HTML = process.argv[2] || path.join(__dirname, 'sample-smarthome.html');
const states = {}, logs = [];
class FakeAdapter extends EventEmitter {
    constructor(o) { super(); this.name = o.name; this.namespace = o.name + '.0'; this.config = { importFile: '0_userdata.0/smarthome.html', webPort: 8082 };
        this.log = { info: m => logs.push('INFO ' + m), warn: m => logs.push('WARN ' + m), error: m => logs.push('ERR ' + m), debug: () => {} };
        setImmediate(() => this.emit('ready')); }
    async setStateAsync(id, val, ack) { states[id] = { val, ack }; }
    setState(id, val, ack) { states[id] = { val, ack }; }
    async getStateAsync(id) { return states[id] || null; }
    async setObjectNotExistsAsync() {}
    async extendForeignObjectAsync() {}
    async getForeignObjectAsync() { return null; }
    async getForeignObjectsAsync() { return {}; }
    subscribeStates() {}
    async readFileAsync(meta, p) { if (meta === '0_userdata.0' && p === 'smarthome.html') return { file: fs.readFileSync(HTML) }; if (meta === '0_userdata.0' && /^Bilder\//.test(p)) return { file: Buffer.from('bild:' + p) }; throw new Error('Not exists'); }
    async writeFileAsync(meta, p, buf) { logs.push('FILE ' + meta + '/' + p + ' ' + buf.length); }
    sendTo(from, cmd, msg) { logs.push('SENDTO ' + JSON.stringify(msg).slice(0, 120)); }
}
const orig = Module.prototype.require;
Module.prototype.require = function (n) { return n === '@iobroker/adapter-core' ? { Adapter: FakeAdapter } : orig.apply(this, arguments); };
const factory = require('../main.js');
const a = factory({});
setTimeout(async () => {
    a.emit('message', { command: 'import', message: { file: '0_userdata.0/gibtsnicht.html' }, from: 'admin', callback: 1 });
    a.emit('stateChange', 'smarthome-dashboard.0.dashboard.importieren', { val: true, ack: false });
    setTimeout(() => {
        const c = states['dashboard.config'];
        console.log(logs.join('\n'));
        console.log('config:', c ? (c.val.length + ' Zeichen, ' + Object.keys(JSON.parse(c.val).widgets).length + ' Kacheln') : 'FEHLT');
        console.log('stand:', states['dashboard.stand'] && states['dashboard.stand'].val);
        if (!c) process.exit(1);
    }, 300);
}, 100);
