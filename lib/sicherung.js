'use strict';
/*
 * Sicherung der Dashboard-Anpassungen (Bearbeiten-Modus: Namen, eigene Seiten, Kacheln, Lampen …)
 *  - jede Nacht (03:15): hat sich etwas geändert, wird der Stand in dashboard.sicherung.1 gelegt, die älteren rücken nach (bis 7)
 *  - dashboard.sicherung.vorher: Stand direkt vor dem Einspielen einer Sicherung oder dem Zurücksetzen (schreibt das Dashboard)
 *  - dashboard.sicherungen: Liste für das Dashboard (Datum und Umfang je Stand)
 */
const ANZ = 7;
function umfang(txt) {
    let A; try { A = JSON.parse(txt || '{}') || {}; } catch (e) { return { seiten: 0, aenderungen: 0 }; }
    const zahl = o => Object.keys(o || {}).length, tief = o => Object.values(o || {}).reduce((s, x) => s + (Array.isArray(x) ? x.length : zahl(x)), 0);
    const aenderungen = ['tabs', 'widgets', 'devices', 'kachelnNeu'].reduce((s, g) => s + zahl(A[g]), 0) + ['lamps', 'raeume', 'raeumeNeu', 'lampenNeu', 'belegung'].reduce((s, g) => s + tief(A[g]), 0) + (A.reihenfolge ? 1 : 0);
    return { seiten: (A.seitenNeu || []).length, kacheln: zahl(A.kachelnNeu), aenderungen: aenderungen + (A.seitenNeu || []).length };
}
class Sicherung {
    constructor(adapter) { this.a = adapter; }
    async start() {
        const a = this.a, obj = (id, name, write) => a.setObjectNotExistsAsync(id, { type: 'state', common: { role: 'json', name, type: 'string', read: true, write: !!write, def: '' }, native: {} });
        for (let i = 1; i <= ANZ; i++) await obj('dashboard.sicherung.' + i, `Sicherung der Anpassungen – Stand ${i} (1 = neuester)`);
        await obj('dashboard.sicherung.vorher', 'Stand vor dem letzten Einspielen/Zurücksetzen', true);
        await obj('dashboard.sicherungen', 'Übersicht der Sicherungen (für das Dashboard)');
        await this.liste();
        let zuletzt = '';
        this.iv = setInterval(() => { const d = new Date(), k = d.toDateString(); if (d.getHours() === 3 && d.getMinutes() >= 15 && zuletzt !== k) { zuletzt = k; this.nacht().catch(e => a.log.warn('Sicherung: ' + e.message)); } }, 60000);
        // beim allerersten Start gleich einen Stand anlegen
        const s1 = await a.getStateAsync('dashboard.sicherung.1');
        if (!s1 || !s1.val) await this.nacht();
    }
    async nacht() {
        const a = this.a, akt = await a.getStateAsync('dashboard.anpassungen'), txt = akt && akt.val ? String(akt.val) : '';
        if (!txt || txt === '{}') return;
        const s1 = await a.getStateAsync('dashboard.sicherung.1');
        let alt = null; try { alt = s1 && s1.val ? JSON.parse(s1.val) : null; } catch (e) { alt = null; }
        if (alt && JSON.stringify(alt.anpassungen) === txt) return;   // nichts geändert
        for (let i = ANZ; i > 1; i--) { const v = await a.getStateAsync('dashboard.sicherung.' + (i - 1)); await a.setStateAsync('dashboard.sicherung.' + i, v && v.val ? v.val : '', true); }
        let anp; try { anp = JSON.parse(txt); } catch (e) { return; }
        await a.setStateAsync('dashboard.sicherung.1', JSON.stringify({ datum: Date.now(), anpassungen: anp }), true);
        a.log.info('Sicherung: Stand der Anpassungen gesichert (' + umfang(txt).aenderungen + ' Änderungen)');
        await this.liste();
    }
    async liste() {
        const a = this.a, l = [];
        for (const k of ['vorher', ...Array.from({ length: ANZ }, (_, i) => String(i + 1))]) {
            const s = await a.getStateAsync('dashboard.sicherung.' + k); if (!s || !s.val) continue;
            let j; try { j = JSON.parse(s.val); } catch (e) { continue; }
            if (!j || !j.anpassungen) continue;
            l.push(Object.assign({ nr: k, datum: j.datum || s.ts }, umfang(JSON.stringify(j.anpassungen))));
        }
        await a.setStateAsync('dashboard.sicherungen', JSON.stringify(l), true);
    }
    /** „vorher“ wurde vom Dashboard geschrieben → Liste aktualisieren */
    stateChange(id) { if (id.endsWith('.dashboard.sicherung.vorher')) this.liste().catch(() => {}); }
    stop() { if (this.iv) clearInterval(this.iv); }
}
module.exports = { Sicherung, umfang };
