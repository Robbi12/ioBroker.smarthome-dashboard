'use strict';
/**
 * Licht & Taster (ersetzt die Licht- und Schalter-Scripts)
 *
 * Bewegungslicht (Tabelle): Melder → Licht an (optional mit Helligkeit), nur nachts und/oder wenn dunkel,
 *   aus nach Nachlauf ohne Bewegung. Von Hand eingeschaltet → Melder gesperrt, bis das Licht wieder aus ist.
 *   Optionaler Wandschalter: an → Licht mit eigener Helligkeit, Melder gesperrt; aus → Licht aus.
 *
 * Taster (Tabelle): Taste → Aktion. Art „Druck“ = sofort, „kurz“/„lang“ = Druck/Loslassen-Paar (lang ab 0,8 s).
 *   Aktion: Befehle mit „;“ getrennt
 *     <ID> = true | false | 25 | 'TEXT'   Datenpunkt schalten (Befehl)
 *     <ID> = toggle                       umschalten
 *     <ID> := wert                        nur Status setzen (bestätigt, z. B. Rückmeldung an einen Knopf)
 *     nur wenn <ID> = wert                weiter nur, wenn die Bedingung stimmt (auch >, <, >=, <=)
 *     nach 120 s <ID> = wert              später schalten (ein neuer Befehl für denselben Datenpunkt ersetzt ihn)
 *     rollo <Gerät> 90                    Rollo auf 90 % – fährt es gerade, stattdessen Stopp
 *   Wert der Taste: leer/true, false, * (jede Änderung), >=90, <=30, oder Texte mit | getrennt (z. B. true|single)
 */
const { Basis, zahl } = require('./basis');

const wahr = v => v === true || v === 1 || v === 'true' || v === '1';
const unwahr = v => v === false || v === 0 || v === 'false' || v === '0';
function wertLesen(s) {
    s = String(s == null ? '' : s).trim();
    if (s === 'true') return true; if (s === 'false') return false;
    if (/^'.*'$|^".*"$/.test(s)) return s.slice(1, -1);
    if (s !== '' && !isNaN(Number(s))) return Number(s);
    return s;
}
/** passt der Wert v zur Regel-Angabe w? */
function passt(w, v, alt) {
    w = String(w == null ? '' : w).trim();
    if (w === '' || w === 'true') return wahr(v);
    if (w === 'false') return unwahr(v);
    if (w === '*') return !alt || alt.val !== v;
    if (w === '*true') return wahr(v) && !(alt && wahr(alt.val));
    const m = /^(>=|<=|>|<|=)\s*(-?[\d.]+)$/.exec(w);
    if (m) { const x = Number(v), y = Number(m[2]); if (isNaN(x)) return false; return m[1] === '>=' ? x >= y : m[1] === '<=' ? x <= y : m[1] === '>' ? x > y : m[1] === '<' ? x < y : x === y; }
    return w.split('|').map(x => x.trim()).some(x => x === 'true' ? wahr(v) : x === 'false' ? unwahr(v) : String(v) === x);
}
/** Aktionstext → Liste von Befehlen */
function aktionLesen(text) {
    const l = [];
    for (let t of String(text || '').split(/;|\n/).map(x => x.trim()).filter(Boolean)) {
        let m;
        if ((m = /^nur wenn\s+(\S+)\s*(>=|<=|=|>|<|!=)\s*(.+)$/i.exec(t))) { l.push({ art: 'wenn', id: m[1], op: m[2], w: m[3].trim() }); continue; }
        let nach = 0;
        if ((m = /^nach\s+(\d+(?:[.,]\d+)?)\s*(s|sek|min|m)?\s+(.+)$/i.exec(t))) { nach = parseFloat(m[1].replace(',', '.')) * (/^m/i.test(m[2] || 's') ? 60000 : 1000); t = m[3]; }
        if ((m = /^rollo\s+(\S+)\s+(\d+)$/i.exec(t))) { l.push({ art: 'rollo', id: m[1].replace(/\.$/, ''), pos: Number(m[2]), nach }); continue; }
        if ((m = /^(\S+)\s*(:=|=)\s*(.+)$/.exec(t))) { const w = m[3].trim(); l.push({ art: m[2] === ':=' ? 'status' : 'setzen', id: m[1], toggle: /^(toggle|!)$/i.test(w), w: wertLesen(w), nach }); continue; }
        l.push({ art: 'fehler', text: t });
    }
    return l;
}

class Licht extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Licht & Taster');
        this.probe = cfg.liProbe !== false;
        const t = zahl(cfg._liTakt, 1), d = v => String(v == null ? '' : v).trim();
        this.c = { takt: t, nacht: d(cfg.liNacht) || '0_userdata.0.Nachtcheck', lang: zahl(cfg.liLangMs, 800) * t, rolloLauf: zahl(cfg.liRolloLaufSek, 15) * 1000 * t };
        this.bw = (Array.isArray(cfg.liBewegung) ? cfg.liBewegung : []).filter(b => b && b.melder && b.licht).map(b => ({
            name: d(b.name) || 'Bewegungslicht', melder: d(b.melder), licht: d(b.licht), hellDp: d(b.hellDp), hell: b.hell === '' || b.hell == null ? null : zahl(b.hell, null),
            nachlauf: zahl(b.nachlaufSek, 90) * 1000 * t, nacht: !!b.nacht, luxDp: d(b.luxDp), luxGrenze: zahl(b.luxGrenze, 150),
            schalter: d(b.schalter), schalterHell: b.schalterHell === '' || b.schalterHell == null ? null : zahl(b.schalterHell, null), sperre: b.sperre !== false,
            z: { timer: null, hand: false, eigen: 0 } }));
        this.regeln = (Array.isArray(cfg.liTaster) ? cfg.liTaster : []).filter(r => r && r.taste && r.aktion).map(r => ({
            name: d(r.name), taste: d(r.taste), wert: d(r.wert), art: ['kurz', 'lang'].includes(r.art) ? r.art : 'druck', los: d(r.los), befehl: !!r.befehl, aktion: aktionLesen(r.aktion), text: d(r.aktion) }));
        this.spaeter = {}; this.fahrt = {}; this.druck = {};
    }

    // ---------- Schreiben ----------
    async schreib(id, val, ack) {
        if (this.probe) return this.log(`Probe: würde ${id} ${ack ? ':=' : '='} ${JSON.stringify(val)}`);
        if (ack) return this.setze(id, val);
        return this.schalte(id, val);
    }
    async ausfuehren(r, quelle) {
        this.log(`${r.name || r.taste}${quelle ? ' (' + quelle + ')' : ''}`, 'debug');
        for (const b of r.aktion) {
            if (b.art === 'fehler') { this.log(`${r.name}: Befehl nicht verstanden – „${b.text}“`, 'warn'); continue; }
            if (b.art === 'wenn') {
                if (!this.da.has(b.id)) await this.abo(b.id);
                const v = this.val(b.id), w = wertLesen(b.w);
                const ok = b.op === '=' ? passt(String(b.w), v) : b.op === '!=' ? !passt(String(b.w), v) : passt(b.op + b.w, v);
                if (!ok) { this.log(`${r.name}: übersprungen – ${b.id} ist ${JSON.stringify(v)}, nicht ${b.op} ${JSON.stringify(w)}`, 'debug'); return; }
                continue;
            }
            const tun = () => b.art === 'rollo' ? this.rollo(b.id, b.pos) : this.setzen(b);
            if (b.nach) {
                const k = b.art === 'rollo' ? 'rollo:' + b.id : b.id;
                if (this.spaeter[k]) clearTimeout(this.spaeter[k]);
                this.spaeter[k] = this.nachher(() => { delete this.spaeter[k]; tun(); }, b.nach * this.c.takt);
            } else {
                const k = b.art === 'rollo' ? 'rollo:' + b.id : b.id;
                if (this.spaeter[k]) { clearTimeout(this.spaeter[k]); delete this.spaeter[k]; }
                await tun();
            }
        }
    }
    async setzen(b) {
        let v = b.w;
        if (b.toggle) { if (!this.da.has(b.id)) await this.abo(b.id); v = !wahr(this.val(b.id)); }
        return this.schreib(b.id, v, b.art === 'status');
    }
    /** Rollo: fährt es → Stopp, sonst auf Position. Shelly (…Cover0) über TargetPosition/Stop, Zigbee über position/state */
    async rollo(p, pos) {
        const shelly = /Cover\d+$/.test(p);
        if (!this.da.has(shelly ? p + '.Position' : p + '.position')) await this.abo(p + '.*');
        const st = String(this.val(p + '.Status') || '');
        const faehrt = !!this.fahrt[p] || (shelly && (st === 'opening' || st === 'closing'));
        if (faehrt) {
            if (this.fahrt[p]) { clearTimeout(this.fahrt[p]); delete this.fahrt[p]; }
            this.log(`Rollo ${p}: Stopp`);
            return shelly ? this.schreib(p + '.Stop', true) : this.schreib(p + '.state', 'STOP');
        }
        const ist = parseInt(this.val(shelly ? p + '.Position' : p + '.position'), 10);
        if (!isNaN(ist) && Math.abs(ist - pos) <= 1) return;
        this.log(`Rollo ${p}: auf ${pos} %`);
        this.fahrt[p] = this.nachher(() => { delete this.fahrt[p]; }, shelly ? 60000 * this.c.takt : this.c.rolloLauf);
        return shelly ? this.schreib(p + '.TargetPosition', pos) : this.schreib(p + '.position', pos);
    }

    // ---------- Bewegungslicht ----------
    lichtAn(b) { return wahr(this.val(b.licht)); }
    freigabe(b) {
        const nacht = b.nacht && this.val(this.c.nacht) === true;
        const lux = parseFloat(this.val(b.luxDp)), dunkel = !!b.luxDp && !isNaN(lux) && lux < b.luxGrenze;
        if (!b.nacht && !b.luxDp) return true;
        return nacht || dunkel;
    }
    async bwSchalten(b, an, hell) {
        b.z.eigen = Date.now();
        if (an && b.hellDp && hell != null) await this.schreib(b.hellDp, hell);
        await this.schreib(b.licht, an);
    }
    bewegung(b, da) {
        if (b.schalter && wahr(this.val(b.schalter))) return;
        if (b.z.hand) return;
        if (da) {
            if (b.z.timer) { clearTimeout(b.z.timer); b.z.timer = null; }
            if (!this.freigabe(b)) return;
            const hellOk = !b.hellDp || b.hell == null || Number(this.val(b.hellDp)) === b.hell;
            if (!this.lichtAn(b) || !hellOk) { this.log(`${b.name}: Bewegung → Licht an${b.hell != null ? ' (' + b.hell + ' %)' : ''}`); this.bwSchalten(b, true, b.hell); }
        } else {
            if (b.z.timer) clearTimeout(b.z.timer);
            b.z.timer = this.nachher(() => {
                b.z.timer = null;
                if (b.schalter && wahr(this.val(b.schalter))) return;
                if (this.lichtAn(b) || this.probe) { this.log(`${b.name}: keine Bewegung mehr → Licht aus`); this.bwSchalten(b, false); }
            }, b.nachlauf);
        }
    }
    lichtGeaendert(b, an) {
        if (Date.now() - b.z.eigen < 3000 * Math.max(this.c.takt, 0.01)) return;   // Rückmeldung des eigenen Befehls
        if (an && b.sperre && !b.z.hand) { b.z.hand = true; if (b.z.timer) { clearTimeout(b.z.timer); b.z.timer = null; } this.log(`${b.name}: von Hand eingeschaltet – Melder gesperrt, bis das Licht aus ist`); }
        if (!an) { b.z.hand = false; if (b.z.timer) { clearTimeout(b.z.timer); b.z.timer = null; } }
    }
    schalter(b, an) {
        if (b.z.timer) { clearTimeout(b.z.timer); b.z.timer = null; }
        this.log(`${b.name}: Wandschalter ${an ? 'an' : 'aus'}`);
        this.bwSchalten(b, an, b.schalterHell);
    }

    // ---------- Taster ----------
    async tasteGedrueckt(id, state, alt) {
        for (const r of this.regeln.filter(r => r.art === 'druck' && r.taste === id)) {
            if (r.befehl && state.ack) continue;
            if (passt(r.wert, state.val, alt)) await this.ausfuehren(r, 'Druck');
        }
        // Druck/Loslassen-Paare
        const kl = this.regeln.filter(r => r.art !== 'druck' && r.taste === id);
        if (kl.length && passt(kl[0].wert, state.val)) {
            const z = this.druck[id] = this.druck[id] || {};
            if (z.timer) clearTimeout(z.timer);
            z.lang = false;
            z.timer = this.nachher(() => { z.timer = null; z.lang = true; kl.filter(r => r.art === 'lang').forEach(r => this.ausfuehren(r, 'lang')); }, this.c.lang);
        }
    }
    losgelassen(id, state) {
        if (!wahr(state.val)) return;
        for (const taste of [...new Set(this.regeln.filter(r => r.art !== 'druck' && r.los === id).map(r => r.taste))]) {
            const z = this.druck[taste]; if (!z) continue;
            const kurz = !!z.timer;
            if (z.timer) { clearTimeout(z.timer); z.timer = null; }
            if (kurz) this.regeln.filter(r => r.art === 'kurz' && r.taste === taste).forEach(r => this.ausfuehren(r, 'kurz'));
            z.lang = false;
        }
    }

    async start() {
        if (!this.bw.length && !this.regeln.length) { this.log('nichts eingetragen', 'warn'); return false; }
        if (this.bw.length) await this.abo(this.c.nacht);
        for (const b of this.bw) {
            for (const id of [b.melder, b.licht, b.hellDp, b.luxDp, b.schalter].filter(Boolean)) await this.abo(id);
            this.on(b.melder, o => { if (!o.oldState || o.oldState.val !== o.state.val) this.bewegung(b, wahr(o.state.val)); });
            this.on(b.licht, o => { if (!o.oldState || wahr(o.oldState.val) !== wahr(o.state.val)) this.lichtGeaendert(b, wahr(o.state.val)); });
            if (b.schalter) this.on(b.schalter, o => { if (!o.oldState || wahr(o.oldState.val) !== wahr(o.state.val)) this.schalter(b, wahr(o.state.val)); });
        }
        const ids = new Set();
        for (const r of this.regeln) {
            r.aktion.filter(b => b.art === 'fehler').forEach(b => this.log(`${r.name || r.taste}: Befehl nicht verstanden – „${b.text}“`, 'warn'));
            if (!ids.has(r.taste)) { ids.add(r.taste); await this.abo(r.taste); this.on(r.taste, o => this.tasteGedrueckt(o.id, o.state, o.oldState)); }
            if (r.los && !ids.has('los:' + r.los)) { ids.add('los:' + r.los); await this.abo(r.los); this.on(r.los, o => this.losgelassen(o.id, o.state)); }
            for (const b of r.aktion) if (b.art === 'rollo') await this.abo(b.id + '.*');
        }
        this.log(`gestartet${this.probe ? ' (Probebetrieb – schaltet nichts)' : ''}: ${this.bw.length} Bewegungslichter (${this.bw.map(b => b.name).join(', ') || '–'}), ${this.regeln.length} Taster-Regeln`);
        return true;
    }
}

// =================================================================================================
// Übernahme aus den bisherigen Scripts
// =================================================================================================
function konstanten(s) { const k = {}; for (const m of s.matchAll(/const\s+(\w+)\s*=\s*'([^']*)'/g)) k[m[1]] = m[2]; return k; }
/** setState-Aufrufe in einem Codeabschnitt → Befehle (Konstanten aufgelöst) */
function befehle(body, k) {
    const out = [], r = x => k[x] || x.replace(/^['"`]|['"`]$/g, '');
    for (const m of body.matchAll(/setState\(\s*([\w.'"`$#{}:\-ÄÖÜäöüß ]+?)\s*,\s*(!getState\([^)]*\)\.val|[^,)]+)\s*(?:,\s*(true|false))?\s*\)/g)) {
        const id = r(m[1].trim()), w = m[2].trim();
        out.push(w.startsWith('!getState') ? `${id} = toggle` : `${id} ${m[3] === 'true' ? ':=' : '='} ${w.replace(/^"(.*)"$/, "'$1'")}`);
    }
    return out;
}
/** Rumpf von on({ id: X, … }, function () { … }) – X als Konstantenname oder '…' */
function handler(s, idText) {
    const i = s.search(new RegExp(`on\\(\\{\\s*id:\\s*${idText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*,`));
    if (i < 0) return null;
    const kandidaten = [s.indexOf('function', i), s.indexOf('=>', i)].filter(x => x >= 0);
    if (!kandidaten.length) return null;
    const a = s.indexOf('{', Math.min(...kandidaten));
    let tiefe = 0;
    for (let j = a; j < s.length; j++) { if (s[j] === '{') tiefe++; else if (s[j] === '}' && --tiefe === 0) return s.slice(a + 1, j); }
    return null;
}

function lichtAusScripten(q, dash) {
    const B = [], R = [], namen = {};
    try { for (const d of Object.values((JSON.parse(dash || '{}').devices) || {})) for (const st of Object.values(d.states || {})) if (st && st.state) namen[st.state.split('.').slice(0, 3).join('.')] = namen[st.state.split('.').slice(0, 3).join('.')] || d.name; } catch (e) { /* egal */ }
    const geraet = id => { const n = namen[String(id).split('.').slice(0, 3).join('.')]; return n ? ` (${n})` : ''; };
    const ziele = aktion => [...new Set(aktion.filter(x => !/^nur wenn/.test(x)).map(x => x.replace(/^nach \S+ s /, '').replace(/^rollo /, '').split(/\s/)[0]).map(id => (namen[id.split('.').slice(0, 3).join('.')] || '').trim()).filter(Boolean))];
    const regel = (name, taste, aktion, art, los, wert, befehl) => {
        const z = ziele(aktion); if (z.length && !/\(/.test(name)) name += ' → ' + (z.length <= 3 ? z.join(', ') : z.slice(0, 2).join(', ') + ` + ${z.length - 2} weitere`);
        R.push({ name, taste, wert: wert || '', art: art || 'druck', los: los || '', aktion: aktion.join('; '), befehl: !!befehl });
    };

    // --- Bewegungslicht Bad (BWM + Shelly, nur nachts, 90 s, Handbetrieb sperrt) ---
    if (q.bad) {
        const k = konstanten(q.bad), t = /\}, (\d+)\);\s*\/\/\s*90 Sekunden|\},\s*(\d{4,6})\);\s*\/\/ \d+ Sekunden/.exec(q.bad);
        B.push({ name: 'Bad', melder: k.bwmId || '', licht: k.shellyLichtId || '', hellDp: '', hell: '', nachlaufSek: t ? Number(t[1] || t[2]) / 1000 : 90, nacht: /nachtcheckId\)\.val === true/.test(q.bad), luxDp: '', luxGrenze: 150, schalter: '', schalterHell: '', sperre: true });
    }
    // --- Bewegungslicht WC (Präsenz, nachts oder dunkel, 40 %, Wandschalter 90 %) ---
    if (q.wc) {
        const k = konstanten(q.wc), z = k.zigbeeLichtId || '';
        const hell = (/brightness`,\s*(\d+)\);\s*\n\s*setState\(`\$\{zigbeeLichtId\}\.state`,\s*true\);\s*\n\s*\}\s*\n\s*\}/.exec(q.wc) || [, 40])[1];
        const sh = (/Schalter: AN[\s\S]*?brightness`,\s*(\d+)/.exec(q.wc) || [, 90])[1];
        const puffer = (/pufferZeit\s*=\s*(\d+)/.exec(q.wc) || [, 5000])[1];
        const lux = (/luxId\)\.val, 10\) < (\d+)/.exec(q.wc) || [, 150])[1];
        B.push({ name: 'WC', melder: k.bwmId || '', licht: z + '.state', hellDp: z + '.brightness', hell: Number(hell), nachlaufSek: Number(puffer) / 1000, nacht: true, luxDp: k.luxId || '', luxGrenze: Number(lux), schalter: k.schalterId || '', schalterHell: Number(sh), sperre: false });
    }
    // --- Alles-aus-Schalter (Blockly) ---
    if (q.allesAus) {
        const s = q.allesAus.split(/\n\/\/JTND/)[0];
        const ids = [...s.matchAll(/'(zigbee2mqtt\.[^']+\.(?:on|off))'/g)].map(m => m[1]);
        const erst = /^\s*setState\('([^']+)'[^,]*,\s*(true|false)\);/m.exec(s);
        const wenn = /if \(getState\('([^']+)'\)\.val == (true|false)\) \{\s*setState\('([^']+)'[^,]*,\s*(true|false)\);/.exec(s);
        const akt = [erst ? `${erst[1]} = ${erst[2]}` : null, wenn ? `nur wenn ${wenn[1]} = ${wenn[2]}` : null, wenn ? `${wenn[3]} = ${wenn[4]}` : null].filter(Boolean);
        ids.forEach(id => regel('Alles-aus-Schalter ' + id.split('.').pop(), id, akt));
    }
    // --- Bad-Taster rechts (press_3/press_4 → Außenrollo 100 / 18, Stopp während der Fahrt) ---
    if (q.badRechts) {
        const s = q.badRechts, cover = (/'([^']+Cover\d+)\.Stop'/.exec(s) || [])[1] || '';
        const pos = [...s.matchAll(/TargetPosition',\s*(\d+)\)/g)].map(m => Number(m[1]));
        const p3 = (/'([^']+\.press_3)'/.exec(s) || [])[1], p4 = (/'([^']+\.press_4)'/.exec(s) || [])[1];
        if (p3) regel('Bad-Taster rechts oben: Außenrollo hoch', p3, [`rollo ${cover} ${pos[0] ?? 100}`]);
        if (p4) regel('Bad-Taster rechts unten: Außenrollo Schatten', p4, [`rollo ${cover} ${pos[1] ?? 18}`]);
    }
    // --- Bad-Taster links (press_1/press_2 → Zigbee-Rollo 90 / 30, Stopp während der Fahrt) ---
    if (q.badLinks) {
        const k = konstanten(q.badLinks), cov = (k.idRolloPos || '').replace(/\.position$/, '');
        const pos = [...q.badLinks.matchAll(/setState\(idRolloPos,\s*(\d+)\)/g)].map(m => Number(m[1]));
        if (k.idTaster1) regel('Bad-Taster links oben: Rollo innen hoch', k.idTaster1, [`rollo ${cov} ${pos[0] ?? 90}`], 'druck', '', 'true|single');
        if (k.idTaster2) regel('Bad-Taster links unten: Rollo innen runter', k.idTaster2, [`rollo ${cov} ${pos[1] ?? 30}`], 'druck', '', 'true|single');
    }
    // --- Knopf „Bad Rollo“ (Dashboard) ↔ Zigbee-Rollo ---
    if (q.badInnen) {
        const s = q.badInnen, knopf = (/on\(\{\s*id:\s*'([^']+)',\s*change:\s*'ne',\s*ack:\s*false/.exec(s) || [])[1], pos = (/setState\('([^']+\.position)',\s*(\d+)\)/.exec(s) || [])[1];
        const zu = (/false\)\s*\{[\s\S]*?position',\s*(\d+)\)/.exec(s) || [, 30])[1], auf = (/\}\s*else\s*\{[\s\S]*?position',\s*(\d+)\)/.exec(s) || [, 90])[1];
        const ob = (/rolloPosition >= (\d+)/.exec(s) || [, 90])[1], un = (/rolloPosition <= (\d+)/.exec(s) || [, 30])[1];
        if (knopf && pos) {
            regel('Knopf Bad-Rollo aus → Rollo zu', knopf, [`${pos} = ${zu}`], 'druck', '', 'false', true);
            regel('Knopf Bad-Rollo an → Rollo auf', knopf, [`${pos} = ${auf}`], 'druck', '', 'true', true);
            regel('Bad-Rollo oben → Knopf an', pos, [`${knopf} := true`], 'druck', '', '>=' + ob);
            regel('Bad-Rollo unten → Knopf aus', pos, [`${knopf} := false`], 'druck', '', '<=' + un);
        }
    }
    // --- Dimmschalter Holzwand ---
    if (q.holzDimmer) {
        const k = konstanten(q.holzDimmer), f = k.dpFernbedienung, l1 = k.dpLampe1, l2 = k.dpLampe2;
        const v = (re, d) => { const m = re.exec(q.holzDimmer); return m ? m[1] : d; };
        const hoch = v(/brightness_move',\s*(\d+)\)/, 20), runter = v(/brightness_move',\s*(-\d+)\)/, -20), an = v(/\.brightness',\s*(\d+)\)/, 25);
        if (f && l1 && l2) {
            regel('Holzwand-Dimmer: heller', f + '.brightness_move_up', [`${l1}.brightness_move = ${hoch}`, `${l2}.brightness_move = ${hoch}`]);
            regel('Holzwand-Dimmer: dunkler', f + '.brightness_move_down', [`${l1}.brightness_move = ${runter}`, `${l2}.brightness_move = ${runter}`]);
            regel('Holzwand-Dimmer: loslassen', f + '.brightness_stop', [`${l1}.brightness_move = 0`, `${l2}.brightness_move = 0`]);
            regel('Holzwand-Dimmer: an', f + '.on', [`${l2}.brightness = ${an}`, `${l1}.brightness = ${an}`, `${l1}.state = true`, `${l2}.state = true`]);
            regel('Holzwand-Dimmer: aus', f + '.off', [`${l2}.state = false`, `${l1}.state = false`]);
        }
    }
    // --- Küchenschalter (IKEA) ---
    if (q.kueche) {
        const s = q.kueche, k = konstanten(s), w = k.wandschalterId || '';
        const liste = n => { const m = new RegExp(`const ${n}\\s*=\\s*\\[([\\s\\S]*?)\\];`).exec(s); return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : []; };
        if (w) {
            regel('Küchenschalter: an', w + '.on', liste('lichterAn').map(id => `${id} = true`));
            regel('Küchenschalter: aus', w + '.off', liste('lichterAus').map(id => `${id} = false`));
            regel('Küchenschalter: hell', w + '.brightness_move_up', liste('lichterMoveUp').map(id => `${id} = true`));
            regel('Küchenschalter: dunkel', w + '.brightness_move_down', liste('shellysMoveDown').map(id => `${id} = false`));
            if (k.triggerDatenpunkt) { regel('Küchenschalter: Pfeil links → Rollos auf', w + '.arrow_left_click', [`${k.triggerDatenpunkt} = false`]); regel('Küchenschalter: Pfeil rechts → Rollos zu', w + '.arrow_right_click', [`${k.triggerDatenpunkt} = true`]); }
        }
        for (const m of s.matchAll(/on\(\{\s*id:\s*'([^']+)\.brightness',\s*change:\s*'ne'\s*\}[\s\S]*?\['([^']+)'\],\s*true\)/g)) regel('Helligkeit geändert → Lampe an' + geraet(m[1]), m[1] + '.brightness', [`${m[2]} = true`], 'druck', '', '*');
    }
    // --- Schlafzimmer-Taster ---
    if (q.schlaf) {
        const s = q.schlaf, k = konstanten(s);
        const szene = (/setState\('(scene\.[^']+)',\s*true\)/.exec(s) || [])[1];
        const hell = (/setState\(shellyDimmerBright,\s*(\d+)\);\s*\n\s*setState\(shellyDimmerSwitch,\s*true\)/.exec(s) || [, 10])[1];
        const zurueck = (/setState\(shellyDimmerBright,\s*(\d+)\);\s*\/\/ Helligkeit/.exec(s) || [, 25])[1];
        const dauer = (/\},\s*(\d{4,7})\);\s*\/\/ 120/.exec(s) || [, 120000])[1] / 1000;
        for (const t of ['taster1_toggle', 'taster2_toggle']) if (k[t] && szene) regel('Schlafzimmer-Taster: Alles aus', k[t], [`${szene} = true`]);
        const licht = [`nur wenn ${k.ID_NACHTCHECK || '0_userdata.0.Nachtcheck'} = true`, `${k.shellyDimmerBright} = ${hell}`, `${k.shellyDimmerSwitch} = true`, `${k.shellyRelaySwitch} = true`,
            `nach ${dauer} s ${k.shellyDimmerSwitch} = false`, `nach ${dauer} s ${k.shellyRelaySwitch} = false`, `nach ${dauer} s ${k.shellyDimmerBright} = ${zurueck}`];
        for (const t of ['taster1_up', 'taster2_up']) if (k[t]) regel('Schlafzimmer-Taster: Orientierungslicht', k[t], licht);
    }
    // --- Wohnzimmer-Taster (Holzwand rechts = Aktionen, Gang = zweiter Taster mit denselben Aktionen) ---
    const wz = (src, aktionenVon, titel) => {
        const k = konstanten(src), A = konstanten(aktionenVon);
        const aktion = ziel => {   // was passiert, wenn „ziel“ (virtueller Klick) auf true geht?
            const h = handler(aktionenVon, ziel); if (h) { const inner = /if \(obj\.state\.val === true\) \{([\s\S]*)\}/.exec(h); return befehle(inner ? inner[1] : h, A); }
            return null;
        };
        for (const [p, l] of Object.keys(k).filter(n => /^(t_)?press/.test(n)).map(n => [n, n.replace('press', 'release')]).filter(x => k[x[1]])) {
            const hp = handler(src, p) || '', hr = handler(src, l) || '';
            const lang = /setTimeout\(function \(\) \{[\s\S]*?setState\((\w+),\s*(true|false)\)/.exec(hp);
            const kurz = /else \{\s*setState\((\w+),\s*true\)/.exec(hr) || /if \(!isHold\w+\) \{[\s\S]*?setState\((\w+),\s*(true|false)\)/.exec(hr);
            const taste = k[p].split('.').pop().replace('press_', 'Taste ').replace('_and_', '+');
            const umsetzen = (name, val) => { const a = val === 'true' || val === undefined ? aktion(name) : null; return a && a.length ? a : [`${k[name] || A[name] || name} = ${val === undefined ? 'true' : val}`]; };
            if (kurz) regel(`${titel}: ${taste} kurz`, k[p], umsetzen(kurz[1], kurz[2]), 'kurz', k[l]);
            if (lang) regel(`${titel}: ${taste} lang`, k[p], umsetzen(lang[1], lang[2]), 'lang', k[l]);
        }
    };
    if (q.wzHolz) wz(q.wzHolz, q.wzHolz, 'Wohnzimmer-Taster Holzwand');
    if (q.wzGang && q.wzHolz) wz(q.wzGang, q.wzHolz, 'Wohnzimmer-Taster Gang');
    // --- kleines „wenn an, dann auch an“-Script (z. B. Drucker → Zubehör) ---
    if (q.mitschalten) {
        const m = /on\(\{\s*id:\s*'([^']+)',\s*change:\s*'ne'\s*\},\s*function\s*\(obj\)\s*\{\s*if \(obj\.state\.val === true\)\s*\{\s*setState\('([^']+)',\s*true\);/.exec(q.mitschalten);
        if (m) regel('Mitschalten' + geraet(m[1]), m[1], [`${m[2]} = true`], 'druck', '', '*true');
    }
    return { liBewegung: B, liTaster: R };
}

module.exports = { Licht, lichtAusScripten, aktionLesen, passt };
