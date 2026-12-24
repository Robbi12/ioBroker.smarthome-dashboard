'use strict';
/**
 * Gemeinsame Grundlage für die Funktionen des Adapters: Zwischenspeicher für fremde Datenpunkte,
 * Abos, Anlegen/Schreiben wie im javascript-Adapter, Timer, die beim Stoppen sicher enden.
 */
class Basis {
    constructor(adapter, name) {
        this.a = adapter; this.name = name;
        this.cache = new Map(); this.da = new Set(); this.handler = new Map(); this.muster = []; this.timer = []; this.iv = []; this.eigen = new Set();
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
        // nur die eigenen Schreibvorgänge dieser Funktion überspringen – was eine andere Funktion des Adapters schreibt (z. B. Nachtcheck), soll wirken
        if (!state || (state.from === 'system.adapter.' + this.a.namespace && this.eigen.has(id))) return;
        const fns = this.handler.get(id); if (fns) fns.forEach(f => { try { f({ id, state, oldState: alt }); } catch (e) { this.log(e.message, 'warn'); } });
    }
    async setze(id, val, common) {
        if (!this.da.has(id)) {
            await this.a.setForeignObjectNotExistsAsync(id, { type: 'state', common: Object.assign({ read: true, write: false }, common || {}), native: {} });
            this.da.add(id);
        }
        this.eigen.add(id);
        const alt = this.cache.get(id);
        if (alt && alt.val === val && alt.ack) return;
        const now = Date.now();
        this.cache.set(id, { val, ack: true, ts: now, lc: alt && alt.val === val ? alt.lc : now });
        await this.a.setForeignStateAsync(id, val, true).catch(e => this.log(`${id} nicht schreibbar – ${e.message}`, 'warn'));
    }
    schalte(id, val) {
        this.eigen.add(id);
        this.cache.set(id, Object.assign({}, this.cache.get(id), { val, ack: false, ts: Date.now() }));
        return this.a.setForeignStateAsync(id, val, false).catch(e => this.log(`${id} nicht schaltbar – ${e.message}`, 'warn'));
    }
    nachher(fn, ms) { const t = setTimeout(() => { this.timer = this.timer.filter(x => x !== t); if (!this.gestoppt) fn(); }, ms); this.timer.push(t); return t; }
    alle(fn, ms) { const t = setInterval(() => { if (!this.gestoppt) fn(); }, ms); this.iv.push(t); return t; }
    /** fn(h, m, wochentag) einmal pro Minute, kurz nach dem Minutenwechsel (für Zeitpläne wie cron) */
    minutenTakt(fn) {
        let zuletzt = '';
        const tick = () => { const d = new Date(), k = d.getHours() + ':' + d.getMinutes();
            if (k !== zuletzt) { zuletzt = k; try { fn(d.getHours(), d.getMinutes(), d.getDay(), d); } catch (e) { this.log(e.message, 'warn'); } } };
        this.alle(tick, 15000);
    }
    /** Probebetrieb: Paare [Name, eigener Datenpunkt, Datenpunkt des Scripts] vergleichen; Abweichung > 2 Min ins Log und nach zielId */
    vergleichen(paare, zielId) {
        this.vgl = this.vgl || {};
        const jetzt = Date.now(), offen = [];
        for (const [name, a, b] of paare) {
            const va = this.val(a), vb = this.val(b);
            if (vb == null) continue;
            const v = this.vgl[name];
            if (String(va) === String(vb)) { if (v && v.gemeldet) this.log(`Vergleich ${name}: wieder gleich (${vb})`); delete this.vgl[name]; continue; }
            if (!v) { this.vgl[name] = { seit: jetzt }; continue; }
            if (!v.gemeldet && jetzt - v.seit > 120000) { v.gemeldet = true; this.log(`Vergleich ${name}: Adapter „${va}“, Script „${vb}“`); }
            if (v.gemeldet) offen.push(name);
        }
        return this.setze(zielId, offen.length ? 'abweichend: ' + offen.join(', ') : 'gleich', { type: 'string', role: 'text', name: 'Vergleich mit dem bisherigen Script' });
    }
    async stop() {
        this.gestoppt = true;
        this.timer.forEach(clearTimeout); this.iv.forEach(clearInterval);
        for (const m of this.muster) try { this.a.unsubscribeForeignStates(m); } catch (e) { /* egal */ }
        this.muster = [];
    }
}
const zahl = (v, d) => { const x = Number(v); return v === '' || v == null || isNaN(x) ? d : x; };
module.exports = { Basis, zahl };
