'use strict';
/**
 * Gemeinsame Grundlage für die Funktionen des Adapters: Zwischenspeicher für fremde Datenpunkte,
 * Abos, Anlegen/Schreiben wie im javascript-Adapter, Timer, die beim Stoppen sicher enden.
 */
class Basis {
    constructor(adapter, name) {
        this.a = adapter; this.name = name;
        this.cache = new Map(); this.da = new Set(); this.handler = new Map(); this.muster = []; this.timer = []; this.iv = [];
    }
    log(t, lvl = 'info') { (this.a.log[lvl] || this.a.log.info)(this.name + ': ' + t); }
    getState(id) { return id ? this.cache.get(id) || null : null; }
    val(id) { const s = this.getState(id); return s ? s.val : null; }
    on(id, fn) { if (!this.handler.has(id)) this.handler.set(id, []); this.handler.get(id).push(fn); }
    async laden(m) {
        const objs = await this.a.getForeignObjectsAsync(m, 'state').catch(() => ({})) || {};
        Object.keys(objs).forEach(id => this.da.add(id));
        const st = await this.a.getForeignStatesAsync(m).catch(() => ({})) || {};
        for (const [id, s] of Object.entries(st)) if (s) this.cache.set(id, s);
    }
    async abo(m) { if (!m || this.muster.includes(m)) return; this.muster.push(m); await this.laden(m); this.a.subscribeForeignStates(m); }
    stateChange(id, state) {
        if (!this.muster.length) return;
        const alt = this.cache.get(id);
        if (state) { this.da.add(id); this.cache.set(id, state); } else this.cache.delete(id);
        if (!state || state.from === 'system.adapter.' + this.a.namespace) return;
        const fns = this.handler.get(id); if (fns) fns.forEach(f => { try { f({ id, state, oldState: alt }); } catch (e) { this.log(e.message, 'warn'); } });
    }
    async setze(id, val, common) {
        if (!this.da.has(id)) {
            await this.a.setForeignObjectNotExistsAsync(id, { type: 'state', common: Object.assign({ read: true, write: false }, common || {}), native: {} });
            this.da.add(id);
        }
        const alt = this.cache.get(id);
        if (alt && alt.val === val && alt.ack) return;
        const now = Date.now();
        this.cache.set(id, { val, ack: true, ts: now, lc: alt && alt.val === val ? alt.lc : now });
        await this.a.setForeignStateAsync(id, val, true).catch(e => this.log(`${id} nicht schreibbar – ${e.message}`, 'warn'));
    }
    schalte(id, val) {
        this.cache.set(id, Object.assign({}, this.cache.get(id), { val, ack: false, ts: Date.now() }));
        return this.a.setForeignStateAsync(id, val, false).catch(e => this.log(`${id} nicht schaltbar – ${e.message}`, 'warn'));
    }
    nachher(fn, ms) { const t = setTimeout(() => { this.timer = this.timer.filter(x => x !== t); if (!this.gestoppt) fn(); }, ms); this.timer.push(t); return t; }
    alle(fn, ms) { const t = setInterval(() => { if (!this.gestoppt) fn(); }, ms); this.iv.push(t); return t; }
    async stop() {
        this.gestoppt = true;
        this.timer.forEach(clearTimeout); this.iv.forEach(clearInterval);
        for (const m of this.muster) try { this.a.unsubscribeForeignStates(m); } catch (e) { /* egal */ }
        this.muster = [];
    }
}
const zahl = (v, d) => { const x = Number(v); return v === '' || v == null || isNaN(x) ? d : x; };
module.exports = { Basis, zahl };
