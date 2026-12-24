'use strict';
/*
 * Zähler – Schritt 8 (vorher die Scripts Tibberlocal_und_Jahreswerte, Wasserzähler, Rundung)
 *  Tibber Pulse: Zählerstände Bezug/Einspeisung lokal von der Bridge (SML), Jahreswerte ab Stichtag 01.03.
 *  Wasser:       Verbrauch heute (l), Woche/Monat/Jahr (m³) aus dem Zählerstand, Wechsel um Mitternacht.
 *  Rundung:      E3DC-Akkustand gerundet (für Jarvis).
 * Datenpunkte bleiben dieselben wie bei den Scripts. Im Probebetrieb schreibt der Adapter nach
 * smarthome-dashboard.<inst>.probe.Zaehler.<gleicher Pfad>; Stände und Basiswerte übernimmt er beim ersten
 * Probestart von den Scripts. Die Bridge wird im Probebetrieb nur jede Minute abgefragt (sie verträgt wenig).
 */
const http = require('http');
const { Basis, zahl } = require('./basis');

const kurz = (id, ns) => id.replace(/^0_userdata\.0\./, '').replace(new RegExp('^' + ns.replace(/\./g, '\\.') + '\\.'), '');

/** SML-Wert für eine OBIS-Kennzahl lesen, Ergebnis in kWh (Skalierung aus den Daten) – wie im Script */
function smlWert(hex, obis) {
    let idx = -1;
    do { idx = hex.indexOf(obis, idx + 1); } while (idx !== -1 && idx % 2 !== 0);
    if (idx === -1) return null;
    const rest = hex.substr(idx + obis.length, 80);
    const re = /621e52([0-9a-f]{2})([56])([2-9])/g; let m;
    while ((m = re.exec(rest)) !== null) {
        if (m.index % 2 !== 0) { re.lastIndex = m.index + 1; continue; }
        let scaler = parseInt(m[1], 16); if (scaler > 127) scaler -= 256;
        const signed = m[2] === '5', bytes = parseInt(m[3], 16) - 1, valHex = rest.substr(m.index + m[0].length, bytes * 2);
        if (valHex.length !== bytes * 2) return null;
        let val = BigInt('0x' + valHex);
        if (signed && ((val >> BigInt(bytes * 8 - 1)) & 1n)) val -= (1n << BigInt(bytes * 8));
        return Math.round(Number(val) * Math.pow(10, scaler) / 10) / 100;
    }
    return null;
}
function smlLesen(hex) {
    const r = {}, c = smlWert(hex, '0100010800ff'), d = smlWert(hex, '0100020800ff');
    if (c !== null && c >= 0) r.consumption = c;
    if (d !== null && d >= 0) r.delivery = d;
    return r;
}
const stichtagJahr = (d = new Date()) => d.getMonth() >= 2 ? d.getFullYear() : d.getFullYear() - 1;

class Zaehler extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Zähler');
        this.cfg = cfg;
        this.probe = cfg.zaehlerProbe !== false;
        this.PP = `${adapter.namespace}.probe.Zaehler`;
        const d = (k, s) => String(cfg[k] != null && cfg[k] !== '' ? cfg[k] : s).trim().replace(/\.$/, '');
        this.t = cfg.tibberAktiv && cfg.tibberIp ? {
            ip: d('tibberIp', ''), port: zahl(cfg._tibberPort, 80), user: d('tibberUser', 'admin'), pass: String(cfg.tibberPass || ''), node: zahl(cfg.tibberNode, 1),
            sml: d('tibberSml', '0_userdata.0.TibberPulse-test.SML'), basis: d('tibberBasis', '0_userdata.0.Stromzähler'),
            startBezug: zahl(cfg.tibberStartBezug, 0), startEinsp: zahl(cfg.tibberStartEinsp, 0),
            intervall: this.probe ? 60 : zahl(cfg.tibberIntervall, 30), fehler: 0, inFolge: 0, seit: null } : null;
        this.w = cfg.wasserAktiv && cfg.wasserZaehler ? { quelle: d('wasserZaehler', ''), basis: d('wasserOrdner', '0_userdata.0.Wasser'),
            maxSprung: zahl(cfg.wasserMaxSprung, 1.0), maxAbw: zahl(cfg.wasserMaxAbweichung, 0.3), maxFluss: zahl(cfg.wasserMaxFluss, 30) } : null;
        this.r = cfg.rundAktiv && cfg.rundQuelle ? { quelle: d('rundQuelle', ''), ziel: d('rundZiel', '0_userdata.0.E3DC.Batterie_SoC_gerundet') } : null;
    }
    z(id) { return this.probe ? `${this.PP}.${kurz(id, this.a.namespace)}` : id; }
    num(id) { const v = parseFloat(this.val(id)); return isNaN(v) ? null : v; }
    async startwert(live, def, common) {
        const id = this.z(live);
        if (this.val(id) != null) { if (!this.da.has(id)) await this.setze(id, this.val(id), common); return; }
        const v = this.probe ? this.val(live) : null;
        await this.setze(id, v != null ? v : def, common);
    }

    // ---------- Tibber Pulse ----------
    tDp() { const T = this.t; return { imp: `${T.sml}.Import_Total_kw_h`, exp: `${T.sml}.Export_Total_kw_h`, ok: `${T.sml}.LastSuccess`,
        sb: `${T.basis}.Stand_01032025_Verbrauch`, se: `${T.basis}.Stand_01032025_Einspeisung`, jv: `${T.basis}.Jahresverbrauch_Verbrauch`, je: `${T.basis}.Jahresverbrauch_Einspeisung`, jahr: `${T.basis}.Stand_Zaehlerjahr` }; }
    abrufen() {
        const T = this.t;
        return new Promise((resolve, reject) => {
            const req = http.request({ host: T.ip, port: T.port, path: `/node_data.json?node_id=${T.node}`, method: 'GET', timeout: 8000,
                headers: { Authorization: 'Basic ' + Buffer.from(`${T.user}:${T.pass}`).toString('base64'), Connection: 'close' } }, res => {
                const teile = []; res.on('data', c => teile.push(c));
                res.on('end', () => res.statusCode === 200 ? resolve(Buffer.concat(teile)) : reject(new Error('HTTP ' + res.statusCode + (res.statusCode === 401 ? ' – Passwort der Bridge falsch?' : ''))));
            });
            req.on('timeout', () => req.destroy(Object.assign(new Error('Zeitüberschreitung'), { code: 'ETIMEDOUT' })));
            req.on('error', reject); req.end();
        });
    }
    async namenSetzen(jahr) {
        const D = this.tDp();
        for (const [id, t] of [[D.sb, 'Verbrauch'], [D.se, 'Einspeisung']]) await this.a.extendForeignObjectAsync(this.z(id), { common: { name: `Stand 01.03.${jahr} ${t}` } }).catch(() => {});
    }
    async neuesJahr(bezug, einsp) {
        const T = this.t, D = this.tDp(), neu = stichtagJahr();
        if (T.jahr == null || neu === T.jahr || !(bezug > 0) || !(einsp > 0)) return;
        T.jahr = neu; T.sb = bezug; T.se = einsp;
        await this.setze(this.z(D.sb), bezug); await this.setze(this.z(D.se), einsp); await this.setze(this.z(D.jahr), neu);
        await this.setze(this.z(D.jv), 0); await this.setze(this.z(D.je), 0);
        await this.namenSetzen(neu);
        this.log(`Tibber: neues Zählerjahr ${neu} – Stichtagsstände gesichert, Jahreswerte auf 0`);
    }
    async tibberLauf() {
        const T = this.t, D = this.tDp();
        let ok = false, fehler = '';
        try {
            const buf = await this.abrufen(); ok = true;
            const r = smlLesen(buf.toString('hex'));
            if (r.consumption !== undefined || r.delivery !== undefined) {
                const kwh = { type: 'number', unit: 'kWh' };
                if (r.consumption !== undefined) await this.setze(this.z(D.imp), r.consumption, Object.assign({ role: 'value.power.consumption', name: 'Import_Total_kw_h' }, kwh));
                if (r.delivery !== undefined) await this.setze(this.z(D.exp), r.delivery, Object.assign({ role: 'value.power.delivery', name: 'Export_Total_kw_h' }, kwh));
                if (r.consumption !== undefined && r.delivery !== undefined) {
                    await this.neuesJahr(r.consumption, r.delivery);
                    if (typeof T.sb === 'number' && r.consumption >= T.sb && r.consumption < 100000) await this.setze(this.z(D.jv), Math.round((r.consumption - T.sb) * 100) / 100);
                    if (typeof T.se === 'number' && r.delivery >= T.se && r.delivery < 100000) await this.setze(this.z(D.je), Math.round((r.delivery - T.se) * 100) / 100);
                }
                await this.setze(this.z(D.ok), Date.now(), { type: 'number', role: 'value.time', name: 'LastSuccess' });
            }
        } catch (e) { if (!ok) fehler = (e.code && !e.message.includes(e.code) ? e.code + ' ' : '') + e.message; else this.a.log.debug('Tibber: Daten nicht lesbar – ' + e.message); }
        if (ok) {
            if (T.inFolge >= 5) this.log(`Tibber-Bridge wieder erreichbar nach ca. ${Math.round((Date.now() - T.seit) / 60000)} Min (${T.inFolge} Fehlversuche)`);
            T.fehler = 0; T.inFolge = 0; T.seit = null;
        } else {
            if (!T.inFolge) T.seit = Date.now();
            T.inFolge++; T.fehler = Math.min(T.fehler + 1, 4);
            this.a.log.debug(`Zähler: Tibber-Abruf fehlgeschlagen (${T.inFolge}. Versuch) – ${fehler}`);
            if (T.inFolge === 5) this.log(`Tibber-Bridge seit 5 Versuchen nicht erreichbar – ${fehler}`, 'warn');
        }
        // Backoff wie im Script: 30 s, 60 s, 120 s, 240 s, höchstens 300 s
        const warte = T.fehler ? Math.min(T.intervall * Math.pow(2, T.fehler), 300) : T.intervall;
        this.nachher(() => this.tibberLauf(), warte * 1000);
    }
    async tibberStart() {
        const T = this.t, D = this.tDp();
        await this.abo(`${T.sml}.*`); await this.abo(`${T.basis}.*`);
        const kwh = { type: 'number', unit: 'kWh' };
        await this.startwert(D.sb, T.startBezug, Object.assign({ name: 'Stand Verbrauch' }, kwh));
        await this.startwert(D.se, T.startEinsp, Object.assign({ name: 'Stand Einspeisung' }, kwh));
        await this.startwert(D.jv, 0, Object.assign({ name: 'Jahresverbrauch Verbrauch' }, kwh));
        await this.startwert(D.je, 0, Object.assign({ name: 'Jahresverbrauch Einspeisung' }, kwh));
        await this.startwert(D.jahr, stichtagJahr(), { type: 'number', name: 'Zählerjahr des Standes' });
        const j = this.num(this.z(D.jahr)); T.jahr = j > 2000 ? j : stichtagJahr();
        T.sb = this.num(this.z(D.sb)); T.se = this.num(this.z(D.se));
        await this.namenSetzen(T.jahr);
        // Stichtag 01.03. um 00:01
        this.minutenTakt((h, m, wt, d) => { if (d.getMonth() === 2 && d.getDate() === 1 && h === 0 && m === 1) this.neuesJahr(this.num(this.z(D.imp)), this.num(this.z(D.exp))); });
        this.nachher(() => this.tibberLauf(), 1500);
        return `Tibber ${T.ip} alle ${T.intervall} s (Zählerjahr ${T.jahr}, Stand ${T.sb} / ${T.se} kWh)`;
    }

    // ---------- Wasser ----------
    wDp() { const B = this.w.basis; return { heute: B + '.Heute', gestern: B + '.Gestern', woche: B + '.Diese_Woche', vorWoche: B + '.Vorherige_Woche', monat: B + '.Dieser_Monat', vorMonat: B + '.Vorheriger_Monat',
        jahr: B + '.Dieses_Jahr', vorJahr: B + '.Vorheriges_Jahr', wechsel: B + '.Letzter_Tageswechsel', bTag: B + '.Zaehlerstand_Basis_Tag', bWoche: B + '.Zaehlerstand_Basis_Woche', bMonat: B + '.Zaehlerstand_Basis_Monat', bJahr: B + '.Zaehlerstand_Basis_Jahr' }; }
    async wasserNeu(stand) {
        const D = this.wDp(), Z = k => this.z(D[k]);
        if (isNaN(stand) || stand <= 0) { this.log(`Wasser: unplausibler Zählerstand (${stand} m³) ignoriert`, 'warn'); return; }
        const b = k => this.num(Z(k)) || stand;
        const tag = b('bTag');
        if (stand < tag) { this.log(`Wasser: Zählerstand ${stand} m³ kleiner als Basis ${tag} m³ – übersprungen`, 'warn'); return; }
        if (stand - tag > (this.num(Z('heute')) || 0) / 1000 + this.w.maxSprung) { this.log(`Wasser: BLOCKIERT – extrem großer Sprung (${stand} m³)`, 'error'); return; }
        if (!this.wasserPlausibel(stand)) return;
        await this.setze(Z('heute'), Math.round(Math.max(0, stand - tag) * 1000));
        await this.setze(Z('woche'), parseFloat(Math.max(0, stand - b('bWoche')).toFixed(3)));
        await this.setze(Z('monat'), parseFloat(Math.max(0, stand - b('bMonat')).toFixed(3)));
        await this.setze(Z('jahr'), parseFloat(Math.max(0, stand - b('bJahr')).toFixed(3)));
    }
    /** Datum aus „Letzter_Tageswechsel“ – eigenes Format 2026-12-25 oder das des alten Scripts („Fri Dec 25 2026 00:00:00 …“) */
    tagVon(w) {
        if (w == null || w === '') return '';
        const s = String(w); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
        const t = typeof w === 'number' ? w : Date.parse(s); return isNaN(t) ? s : this.tagText(new Date(t));
    }
    /**
     * Ablesefehler der Kamera (AI-on-the-Edge) abfangen: Ein Wasserzähler läuft nie rückwärts, und mehr als maxFluss l/min
     * fließen nicht. Rückwärts → verwerfen (erst nach 6 übereinstimmenden Werten über 20 Min als neuer Stand übernommen,
     * z. B. nach Zählertausch); zu großer Sprung → erst übernehmen, wenn der nächste Wert ihn bestätigt.
     */
    wasserPlausibel(stand) {
        const jetzt = Date.now(), ok = this.wOk, uhr = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        const annehmen = () => { this.wOk = { stand, t: jetzt }; this.wKand = null; this.wRueck = []; return true; };
        if (!ok) return annehmen();
        const diff = stand - ok.stand;
        if (diff < -0.0015) {
            const r = this.wRueck = (this.wRueck || []).filter(x => Math.abs(x.stand - stand) <= 0.003); r.push({ stand, t: jetzt });
            if (r.length >= 6 && jetzt - r[0].t >= 20 * 60000) { this.log(`Wasser: Zählerstand seit 20 Min dauerhaft ${stand} m³ (vorher ${ok.stand} m³) – wird übernommen (Zählertausch?)`, 'warn'); return annehmen(); }
            if (!this.wRueckLog || jetzt - this.wRueckLog > 30 * 60000) { this.wRueckLog = jetzt; this.log(`Wasser: ${uhr} Zählerstand ${stand} m³ kleiner als zuletzt ${ok.stand} m³ – Ablesefehler, wird ignoriert`, 'warn'); }
            return false;
        }
        const erlaubt = (this.w.maxFluss * Math.max(1, (jetzt - ok.t) / 60000) + 30) / 1000;
        if (diff > erlaubt) {
            if (this.wKand != null && stand >= this.wKand - 0.001 && stand - this.wKand <= erlaubt) { this.log(`Wasser: Sprung auf ${stand} m³ bestätigt – übernommen`); return annehmen(); }
            this.wKand = stand;
            this.log(`Wasser: ${uhr} Zählerstand springt von ${ok.stand} auf ${stand} m³ (+${Math.round(diff * 1000)} l) – mögliche Fehlablesung, warte auf den nächsten Wert`, 'warn');
            return false;
        }
        return annehmen();
    }
    tagText(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    async wasserMitternacht(d) {
        const D = this.wDp(), Z = k => this.z(D[k]);
        const roh = parseFloat(this.val(this.w.quelle)) || 0, stand = this.wOk ? this.wOk.stand : roh; if (stand <= 0) return;
        if (Math.abs(roh - stand) > 0.0015) this.log(`Wasser: Tageswechsel mit dem letzten gültigen Zählerstand ${stand} m³ (gemeldet: ${roh} m³)`);
        // nur einmal pro Tag (z. B. bei einem Neustart um Mitternacht nicht doppelt)
        const tag = this.tagText(d);
        if (this.tagVon(this.val(Z('wechsel'))) === tag) return this.log('Wasser: Tageswechsel heute schon erledigt – übersprungen');
        // Hat schon jemand anderes (das alte Script „Wasserzähler“) zurückgesetzt? Dann „Gestern“ nicht mit 0 überschreiben
        const h = this.getState(Z('heute')), eigen = 'system.adapter.' + this.a.namespace;
        if (h && h.val === 0 && h.from && h.from !== eigen && Date.now() - (h.lc || h.ts || 0) < 5 * 60000) {
            this.log('Wasser: „Heute“ wurde gerade von einem anderen Script auf 0 gesetzt – läuft das Script „Wasserzähler“ noch? Bitte stoppen. „Gestern“ bleibt unverändert.', 'warn');
            await this.setze(Z('wechsel'), tag, { type: 'string', role: 'date', name: 'Letzter Tageswechsel' }); return;
        }
        const letzter = (this.num(Z('bTag')) || 0) + (this.num(Z('heute')) || 0) / 1000;
        if (Math.abs(stand - letzter) > this.w.maxAbw) { this.log(`Wasser: Reset abgebrochen – Zählerstand ${stand} m³ passt nicht zum letzten gültigen Stand (${letzter.toFixed(3)} m³). Bitte prüfen!`, 'error'); return; }
        const heute = this.num(Z('heute')) || 0;
        if (heute < 5000) await this.setze(Z('gestern'), heute); else this.log(`Wasser: Verbrauch heute (${heute} l) unplausibel – „Gestern“ nicht überschrieben`, 'warn');
        await this.setze(Z('heute'), 0); await this.setze(Z('bTag'), stand);
        const rollen = async (wert, vor, basis) => { await this.setze(Z(vor), this.num(Z(wert)) || 0); await this.setze(Z(wert), 0); await this.setze(Z(basis), stand); };
        if (d.getDay() === 1) await rollen('woche', 'vorWoche', 'bWoche');
        if (d.getDate() === 1) await rollen('monat', 'vorMonat', 'bMonat');
        if (d.getMonth() === 0 && d.getDate() === 1) await rollen('jahr', 'vorJahr', 'bJahr');
        await this.setze(Z('wechsel'), tag, { type: 'string', role: 'date', name: 'Letzter Tageswechsel' });
        this.log(`Wasser: Tageswechsel erledigt (gestern ${heute} l)`);
    }
    async wasserStart() {
        const W = this.w, D = this.wDp();
        await this.abo(W.quelle); await this.abo(W.basis + '.*');
        const l = { type: 'number', role: 'value.consumption' };
        for (const [k, name, unit] of [['heute', 'Verbrauch Heute', 'l'], ['gestern', 'Verbrauch Gestern', 'l'], ['woche', 'Verbrauch Diese Woche', 'm³'], ['vorWoche', 'Verbrauch Vorherige Woche', 'm³'],
            ['monat', 'Verbrauch Dieser Monat', 'm³'], ['vorMonat', 'Verbrauch Vorheriger Monat', 'm³'], ['jahr', 'Verbrauch Dieses Jahr', 'm³'], ['vorJahr', 'Verbrauch Vorheriges Jahr', 'm³']])
            await this.startwert(D[k], 0, Object.assign({ name, unit }, l));
        for (const [k, name] of [['bTag', 'Basiswert Tag (m³)'], ['bWoche', 'Basiswert Woche (m³)'], ['bMonat', 'Basiswert Monat (m³)'], ['bJahr', 'Basiswert Jahr (m³)']])
            await this.startwert(D[k], 0, { type: 'number', role: 'value', name });
        const stand = parseFloat(this.val(W.quelle)) || 0;
        if (stand > 0) for (const k of ['bTag', 'bWoche', 'bMonat', 'bJahr']) if (!(this.num(this.z(D[k])) > 0)) await this.setze(this.z(D[k]), stand);
        // Startwert für die Plausibilitätsprüfung: aktueller Stand, wenn er zum letzten gültigen passt, sonst der letzte gültige
        { const D2 = this.wDp(), letzter = (this.num(this.z(D2.bTag)) || 0) + (this.num(this.z(D2.heute)) || 0) / 1000;
          this.wOk = letzter > 0 && (stand < letzter - 0.0015 || stand - letzter > this.w.maxAbw) ? { stand: letzter, t: Date.now() } : stand > 0 ? { stand, t: Date.now() } : null; }
        this.on(W.quelle, o => { if (o.state.val != null) this.wasserNeu(parseFloat(o.state.val)).catch(e => this.log(e.message, 'warn')); });
        // Tageswechsel um 0:00 – und nachholen, falls der Adapter um Mitternacht nicht lief (Update, Neustart)
        this.minutenTakt((h, m, wt, d) => {
            const tag = this.tagText(d), w = this.tagVon(this.val(this.z(D.wechsel)));
            if ((h === 0 && m === 0) || (w && w !== tag && this.wNachgeholt !== tag)) {
                if (!(h === 0 && m === 0)) { this.wNachgeholt = tag; this.log(`Wasser: Tageswechsel ${tag} wird nachgeholt (letzter am ${w}) – der Adapter lief um Mitternacht nicht`); }
                this.wasserMitternacht(d).catch(e => this.log(e.message, 'warn'));
            }
        });
        return `Wasser aus ${W.quelle}`;
    }

    // ---------- Rundung ----------
    async rundStart() {
        const R = this.r;
        await this.abo(R.quelle); await this.abo(R.ziel);
        const z = this.z(R.ziel);
        const setz = v => { if (v == null || isNaN(parseFloat(v))) return; this.setze(z, Math.round(parseFloat(v)), { type: 'number', role: 'value.battery', unit: '%', name: 'E3DC Batterie SoC gerundet für Jarvis' }); };
        this.on(R.quelle, o => setz(o.state.val));
        setz(this.val(R.quelle));
        return `Rundung ${R.quelle}`;
    }

    async start() {
        if (!this.t && !this.w && !this.r) { this.log('weder Tibber, Wasser noch Rundung eingetragen', 'error'); return false; }
        if (this.t && !this.t.pass) this.log('Tibber: kein Passwort für die Bridge eingetragen', 'warn');
        if (this.probe) await this.abo(this.PP + '.*');
        const teile = [];
        if (this.t) teile.push(await this.tibberStart());
        if (this.w) teile.push(await this.wasserStart());
        if (this.r) teile.push(await this.rundStart());
        if (this.probe) this.minutenTakt(() => this.vergleichen([
            ...(this.t ? [['Jahresverbrauch', this.z(this.tDp().jv), this.tDp().jv], ['Jahreseinspeisung', this.z(this.tDp().je), this.tDp().je]] : []),
            ...(this.w ? [['Wasser heute', this.z(this.wDp().heute), this.wDp().heute], ['Wasser Jahr', this.z(this.wDp().jahr), this.wDp().jahr]] : []),
        ], this.PP + '.Vergleich'));
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schreibt nach ' + this.PP + ')' : ''} · ${teile.join(' · ')}`);
        return true;
    }
}

/** Einstellungen aus den bisherigen Scripts lesen (das Bridge-Passwort landet verschlüsselt in den Einstellungen) */
function zaehlerAusScripten(q) {
    const s = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*['"\`]([^'"\`]*)['"\`]`).exec(src || ''); return m ? m[1] : undefined; };
    const z = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*([\\d.]+)`).exec(src || ''); return m ? Number(m[1]) : undefined; };
    const n = {}, set = (k, v) => { if (v !== undefined && v !== '') n[k] = v; };
    if (q.tibber) {
        set('tibberIp', s(q.tibber, 'bridgeIP'));
        const pw = s(q.tibber, 'bridgePassword'); if (pw && !/^DEIN_/.test(pw)) n.tibberPass = pw;
        const u = /user:\s*'([^']+)'/.exec(q.tibber); if (u) n.tibberUser = u[1];
        const nd = /node_id=(\d+)/.exec(q.tibber); if (nd) n.tibberNode = Number(nd[1]);
        const sml = s(q.tibber, 'idPath'); if (sml) n.tibberSml = sml.replace(/\.$/, '');
        set('tibberBasis', s(q.tibber, 'BASE_PATH'));
        set('tibberStartBezug', z(q.tibber, 'STICHTAG_VERBRAUCH_BLOCKLY')); set('tibberStartEinsp', z(q.tibber, 'STICHTAG_EINSPEISUNG_BLOCKLY'));
        set('tibberIntervall', z(q.tibber, 'INTERVALL_NORMAL'));
        n.tibberAktiv = true;
    }
    if (q.wasser) {
        set('wasserZaehler', s(q.wasser, 'mqttZaehlerstand'));
        const h = s(q.wasser, 'dpHeute'); if (h) n.wasserOrdner = h.replace(/\.[^.]+$/, '');
        set('wasserMaxSprung', z(q.wasser, 'MAX_SPRUNG_M3')); set('wasserMaxAbweichung', z(q.wasser, 'MAX_ABWEICHUNG_RESET'));
        n.wasserAktiv = true;
    }
    if (q.rund) { set('rundQuelle', s(q.rund, 'ID_ORIGINAL')); set('rundZiel', s(q.rund, 'ID_ZIEL')); n.rundAktiv = true; }
    return n;
}
module.exports = { Zaehler, zaehlerAusScripten, smlLesen };
