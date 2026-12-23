'use strict';
/*
 * Haushaltsgeräte – Schritt 7 (vorher die Scripts Waschmaschine, Trockner, Waschküche, Spülmaschine, Hilfsscript)
 *  Waschmaschine / Trockner: Lauf über die Leistung der Zigbee-Steckdose erkennen, Laufzeit zählen,
 *    „fertig – ausräumen“ nach der Wartezeit, Ansage über Alexa, nach 60 Min automatisch „ausgeräumt“.
 *  Waschküche: HTML für Jarvis (0_userdata.0.Waschkueche_Anzeige_HTML) – unverändert wie im Script.
 *  Spülmaschine: Restzeit und Fortschritt-Text aus Home Connect.
 *  Diagnose: höchste / niedrigste Leistung des laufenden Programms.
 * Datenpunkte bleiben dieselben wie bei den Scripts. Im Probebetrieb schreibt der Adapter nach
 * smarthome-dashboard.<inst>.probe.Haushalt.<gleicher Pfad> und sagt nichts über Alexa an.
 */
const { Basis, zahl } = require('./basis');

const an = v => v === true || v === 'true' || v === 1 || v === '1';
const kurz = (id, ns) => id.replace(/^0_userdata\.0\./, '').replace(new RegExp('^' + ns.replace(/\./g, '\\.') + '\\.'), '');

class Haushalt extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Haushaltsgeräte');
        this.cfg = cfg;
        this.probe = cfg.haushaltProbe !== false;
        this.PP = `${adapter.namespace}.probe.Haushalt`;
        const d = (k, s) => String(cfg[k] || s).trim().replace(/\.$/, '');
        this.alexa = d('hhAlexa', '');
        this.geraete = [
            { key: 'wm', name: 'Waschmaschine', titel: 'Die Waschmaschine ist fertig.', ordner: d('wmOrdner', '0_userdata.0.Waschmaschine'), stName: 'Waschmaschine',
                power: d('wmPower', ''), energy: d('wmEnergy', ''), grenz: zahl(cfg.wmGrenzW, 5), neustart: 0, warte: zahl(cfg.wmWarteMin, 7), sperre: false, aktiv: cfg.wmAktiv !== false },
            { key: 'tr', name: 'Trockner', titel: 'Der Wäschetrockner ist fertig.', ordner: d('trOrdner', '0_userdata.0.Trockner'), stName: 'Trockner',
                power: d('trPower', ''), energy: d('trEnergy', ''), grenz: zahl(cfg.trGrenzW, 35), neustart: zahl(cfg.trNeustartW, 300), warte: zahl(cfg.trWarteMin, 5), sperre: true, aktiv: cfg.trAktiv !== false },
        ].filter(g => g.aktiv && g.power);
        this.autoAusMin = zahl(cfg.hhAutoAusMin, 60);
        this.html = d('hhHtml', '0_userdata.0.Waschkueche_Anzeige_HTML');
        this.ww = { temp: d('hhWwTemp', ''), sommer: d('hhWwSommer', ''), pumpe: d('hhWwPumpe', '') };
        this.diag = cfg.hhDiagnose !== false ? { ordner: d('hhDiagOrdner', '0_userdata.0.Waschkueche_Diagnose'), min: zahl(cfg.hhDiagMinW, 1.5) } : null;
        const E = d('e3dcEms', 'e3dc-rscp.0.EMS');
        this.amp = cfg.hhAmpel !== false ? { prognose: d('hhPrognose', '0_userdata.0.Solar.Prognose'), grid: E + '.POWER_GRID', bat: E + '.POWER_BAT', soc: E + '.BAT_SOC',
            kw: zahl(cfg.hhAmpelKw, 1.5), soc0: zahl(cfg.hhAmpelSoc, 80), wasser: d('hhWasserHeute', '0_userdata.0.Wasser.Heute'), pflegeNach: zahl(cfg.hhPflegeNach, 5) } : null;
        this.sp = cfg.spAktiv !== false && cfg.spGeraet ? { dev: d('spGeraet', ''), ordner: d('spOrdner', '0_userdata.0.Spülmaschine'), max: 0 } : null;
    }
    /** Ziel-Datenpunkt: live = Pfad des Scripts, Probe = gleicher Pfad unter probe.Haushalt */
    z(id) { return this.probe ? `${this.PP}.${kurz(id, this.a.namespace)}` : id; }
    g(g, k) { return this.z(`${g.ordner}.${k}`); }
    async startwert(live, common) {
        const id = this.z(live);
        if (this.val(id) == null && this.probe && this.val(live) != null) await this.setze(id, this.val(live), common);
        else if (this.val(id) == null) await this.setze(id, common.def, common);
        else if (!this.da.has(id)) await this.setze(id, this.val(id), common);
    }
    sag(text) {
        if (!this.alexa) return;
        if (this.probe) { this.log(`Probe: würde über Alexa sagen „${text}“`); return; }
        this.schalte(this.alexa, text);
    }

    // ---------- Waschmaschine / Trockner ----------
    async geraetStart(g) {
        const st = { type: 'boolean', role: 'indicator', def: false };
        await this.startwert(`${g.ordner}.${g.stName}`, Object.assign({ name: g.name + ' läuft' }, st));
        await this.startwert(`${g.ordner}.Auszuraeumen`, Object.assign({ name: g.name + ' auszuräumen', write: true }, st));
        await this.startwert(`${g.ordner}.Laufzeit`, { type: 'number', role: 'value', unit: 's', name: 'Laufzeit', def: 0 });
        await this.startwert(`${g.ordner}.Betriebszeit`, { type: 'number', role: 'value', unit: 'min', name: 'Betriebszeit', def: 0 });
        await this.startwert(`${g.ordner}.Gesamtverbrauch`, { type: 'string', role: 'text', name: 'Gesamtverbrauch', def: 'Gesamt: - kWh' });
        this.on(g.power, o => this.leistung(g, parseFloat(o.state.val) || 0));
        if (g.energy) this.on(g.energy, o => { this.setze(this.g(g, 'Gesamtverbrauch'), `Gesamt: ${(Number(o.state.val) || 0).toFixed(1)} kWh`); this.zeichnen(); });
        // „ausgeräumt“ von außen (Jarvis-Klick, Dashboard) – im Probebetrieb auch am Datenpunkt des Scripts
        const aus = o => { if (an(o.state.val)) { this.autoAus(g); this.zeichnen(); } else this.ausgeraeumt(g, true); };
        this.on(this.g(g, 'Auszuraeumen'), aus);
        if (this.probe) this.on(`${g.ordner}.Auszuraeumen`, aus);
        const laeuft = an(this.val(this.g(g, g.stName))), raus = an(this.val(this.g(g, 'Auszuraeumen')));
        if (laeuft && !(g.sperre && raus)) { g.sek = parseInt(this.val(this.g(g, 'Laufzeit')), 10) || 0; this.zaehlerStart(g); }
        if (raus) this.autoAus(g);
    }
    leistung(g, w) {
        const laeuft = an(this.val(this.g(g, g.stName)));
        if (g.sperre && an(this.val(this.g(g, 'Auszuraeumen')))) return this.zeichnen();   // Trockner fertig: Knitterschutz-Schwankungen ignorieren
        if (w > g.grenz) {
            if (g.timer) {
                if (g.neustart && w < g.neustart) { this.log(`${g.name}: Knitterschutz-Spitze (${w} W) – Ende-Timer läuft weiter`); return this.zeichnen(); }
                clearTimeout(g.timer); g.timer = null;
                this.zaehlerStart(g);
                this.log(`${g.name} arbeitet weiter (${w} W) – Ende-Timer abgebrochen`);
            } else if (!laeuft) {
                g.sek = 1;
                if (g.energy && this.val(g.energy) != null) this.setze(this.g(g, 'Lauf_Start_kWh'), Number(this.val(g.energy)) || 0, { type: 'number', role: 'value', unit: 'kWh', name: 'Energiestand beim Start des Laufs' });
                this.setze(this.g(g, 'Laufzeit'), 1); this.setze(this.g(g, 'Betriebszeit'), 1);
                this.setze(this.g(g, 'Auszuraeumen'), false); this.setze(this.g(g, g.stName), true);
                this.zaehlerStart(g);
                this.log(`${g.name} gestartet (${w} W)`);
            }
        } else if (laeuft && !g.timer) {
            this.zaehlerStopp(g);
            this.log(`${g.name}: Leistung unter ${g.grenz} W (${w} W) – fertig in ${g.warte} Min, wenn sie nicht wieder steigt`);
            g.timer = this.nachher(() => this.fertig(g), g.warte * 60000);
        }
        this.zeichnen();
    }
    async fertig(g) {
        g.timer = null; this.zaehlerStopp(g);
        await this.setze(this.g(g, g.stName), false);
        await this.setze(this.g(g, 'Auszuraeumen'), true);
        const e0 = parseFloat(this.val(this.g(g, 'Lauf_Start_kWh'))), e1 = g.energy ? parseFloat(this.val(g.energy)) : NaN;
        const lauf = { ende: Date.now(), min: Math.round((parseInt(this.val(this.g(g, 'Laufzeit')), 10) || 0) / 60), kwh: !isNaN(e0) && !isNaN(e1) && e1 >= e0 ? Math.round((e1 - e0) * 10) / 10 : null };
        await this.setze(this.g(g, 'Letzter_Lauf'), JSON.stringify(lauf), { type: 'string', role: 'json', name: 'Letzter Lauf (Ende, Minuten, kWh)' });
        if (g.key === 'tr') await this.setze(this.g(g, 'Pflege_Laeufe'), (parseInt(this.val(this.g(g, 'Pflege_Laeufe')), 10) || 0) + 1, { type: 'number', role: 'value', name: 'Trocknungen seit letzter Reinigung (0 = gereinigt)', write: true });
        this.log(`${g.name} ist fertig – auszuräumen`);
        this.sag(g.titel);
        this.autoAus(g); this.zeichnen();
    }
    /** nach 60 Min gilt die Maschine als ausgeräumt (wie im Script Waschküche) */
    autoAus(g) {
        if (g.autoT) clearTimeout(g.autoT);
        g.autoT = this.nachher(() => { g.autoT = null; this.log(`${g.name}: ${this.autoAusMin} Min vorbei – gilt als ausgeräumt`); this.ausgeraeumt(g, false); }, this.autoAusMin * 60000);
    }
    async ausgeraeumt(g, vonAussen) {
        if (g.autoT) { clearTimeout(g.autoT); g.autoT = null; }
        if (!vonAussen && !an(this.val(this.g(g, 'Auszuraeumen')))) return;
        this.zaehlerStopp(g); g.sek = 0;
        if (g.sperre){ if (g.timer) { clearTimeout(g.timer); g.timer = null; } await this.setze(this.g(g, g.stName), false); }
        await this.setze(this.g(g, 'Auszuraeumen'), false);
        await this.setze(this.g(g, 'Laufzeit'), 0); await this.setze(this.g(g, 'Betriebszeit'), 0);
        this.log(`${g.name} ausgeräumt – Zähler genullt`);
        this.zeichnen();
    }
    zaehlerStart(g) {
        this.zaehlerStopp(g);
        if (g.sek == null) g.sek = parseInt(this.val(this.g(g, 'Laufzeit')), 10) || 0;
        g.iv = setInterval(() => {
            if (this.gestoppt) return this.zaehlerStopp(g);
            g.sek++;
            this.setze(this.g(g, 'Laufzeit'), g.sek);
            const m = Math.max(1, Math.floor(g.sek / 60));
            if (m !== (parseInt(this.val(this.g(g, 'Betriebszeit')), 10) || 0)) { this.setze(this.g(g, 'Betriebszeit'), m); this.zeichnen(); }
        }, 1000);
    }
    zaehlerStopp(g) { if (g.iv) { clearInterval(g.iv); g.iv = null; } }

    // ---------- Waschküche-HTML für Jarvis (wie im Script) ----------
    zeichnen() { if (this.zT) return; this.zT = this.nachher(() => { this.zT = null; this.htmlSchreiben(); }, 300); }
    htmlSchreiben() {
        const v = (id, d) => { const s = id && this.getState(id); return s && s.val != null ? s.val : d; };
        const wm = this.geraete.find(g => g.key === 'wm'), tr = this.geraete.find(g => g.key === 'tr');
        const lese = g => g ? { laeuft: v(this.g(g, g.stName), false), watt: parseFloat(v(g.power, 0)) || 0, min: String(v(this.g(g, 'Betriebszeit'), '0')),
            kwh: v(this.g(g, 'Gesamtverbrauch'), 'Gesamt: - kWh'), raus: v(this.g(g, 'Auszuraeumen'), false), raw: this.g(g, 'Auszuraeumen'), live: `${g.ordner}.Auszuraeumen` } : { laeuft: false, raus: false };
        const W = lese(wm), T = lese(tr);
        let html;
        if (!W.laeuft && !T.laeuft && !W.raus && !T.raus && this.amp && (html = this.ampelHtml())) {
            // Waschampel
        } else if (!W.laeuft && !T.laeuft && !W.raus && !T.raus) {
            const wwTemp = parseFloat(v(this.ww.temp, 0)).toFixed(1), istSommer = v(this.ww.sommer, false);
            const sPump = String(v(this.ww.pumpe, 'off')).toLowerCase().trim(), pumpeLaeuft = sPump === 'on' || sPump === 'true' || sPump === '1';
            html = `
        <style>
            .wk-placeholder { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 95px; padding: 6px 8px; background: transparent !important; border-radius: 10px; border: none; font-family: Roboto, sans-serif; box-sizing: border-box; }
            .wk-placeholder-content { text-align: center; font-size: 11px; letter-spacing: 0.3px; line-height: 1.4; width: 100%; }
            .wk-placeholder-title { color: #8a8a8a; font-weight: bold; font-size: 11px; margin-bottom: 3px; display: flex; align-items: center; justify-content: center; gap: 4px; }
            .wk-placeholder-info { color: #bbb; font-size: 11px; }
            .wk-pump-active { color: #4CAF50; font-weight: bold; animation: wkp-pulse 1.6s infinite; }
            @keyframes wkp-pulse { 0% { opacity: 0.7; } 50% { opacity: 1; } 100% { opacity: 0.7; } }
        </style>
        <div class="wk-placeholder"><div class="wk-placeholder-content">
            <div class="wk-placeholder-title"><span>🧺</span> Waschküche bereit</div>
            <div class="wk-placeholder-info">
                Warmwasser: <strong style="color: #ff9800;">${wwTemp} °C</strong><br>
                Modus: <strong>${an(istSommer) ? 'Sommerzeit' : 'Winterzeit'}</strong><br>
                Speicherpumpe: <span class="${pumpeLaeuft ? 'wk-pump-active' : ''}" style="color: ${pumpeLaeuft ? '#4CAF50' : '#8a8a8a'};">${pumpeLaeuft ? 'Läuft' : 'Aus'}</span>
            </div>
        </div></div>`;
        } else {
            const kwhKurz = t => { const m = String(t).match(/[\d.,]+/); return m ? m[0] + ' kWh' : '- kWh'; };
            // Klick „ausgeräumt“ setzt – wie bisher – den Datenpunkt über die simple-api (im Probebetrieb den des Scripts)
            const klick = id => `<a class="jarvis-click-link" href="#" onclick="new Image().src='http://' + window.location.hostname + ':8087/set/${id}?value=false'; return false;"></a>`;
            html = `
    <style>
        @keyframes symbol-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes emoji-pulse { 0% { transform: scale(0.92); opacity: 0.8; } 50% { transform: scale(1.08); opacity: 1; } 100% { transform: scale(0.92); opacity: 0.8; } }
        @keyframes pulse-green { 0% { box-shadow: 0 0 3px rgba(76, 175, 80, 0.15); border-color: rgba(76, 175, 80, 0.3); } 50% { box-shadow: 0 0 10px rgba(76, 175, 80, 0.4); border-color: rgba(76, 175, 80, 0.8); } 100% { box-shadow: 0 0 3px rgba(76, 175, 80, 0.1); border-color: rgba(76, 175, 80, 0.3); } }
        .wk-card { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; width: 100%; max-width: 100%; padding: 2px; margin: 0 auto; font-family: Roboto, sans-serif; color: #fff; box-sizing: border-box; }
        .wk-container-box { position: relative; width: 100%; box-sizing: border-box; }
        .wk-row { display: flex; flex-direction: column; align-items: center; justify-content: center; background: #121212 !important; padding: 8px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.08); text-align: center; width: 100%; box-sizing: border-box; }
        .jarvis-click-link { position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 10; cursor: pointer; text-decoration: none; background: transparent; }
        .wk-icon-frame { display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; margin-bottom: 4px; font-size: 22px; box-sizing: border-box; }
        .ani-spin { animation: symbol-spin 4s linear infinite; display: inline-block; }
        .ani-pulse { animation: emoji-pulse 1.6s ease-in-out infinite; display: inline-block; }
        .wk-info { width: 100%; }
        .wk-title { font-size: 12px; font-weight: bold; margin-bottom: 2px; letter-spacing: 0.3px; }
        .wk-status { font-size: 10px; color: #8a8a8a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.2; }
        .wk-bar-container { width: 100%; background: rgba(255,255,255,0.04); height: 3px; border-radius: 2px; overflow: hidden; margin-top: 6px; border: 1px solid rgba(255,255,255,0.01); }
        .wk-bar { height: 100%; transition: width 1s ease-in-out; }
    </style>
    <div class="wk-card">`;
            const zeile = (X, g, titel, farbe, rand, icon, verlauf, maxMin, pauseW, pauseText) => {
                const minNum = parseInt(X.min, 10) || 0, pause = an(X.laeuft) && X.watt <= pauseW;
                let status, rowStyle = `border-color: ${rand};`, titleStyle = `color: ${farbe};`, iconHtml = icon, prozent = Math.min(100, Math.round(minNum / maxMin * 100)), bar = verlauf, ov = '';
                if (an(X.raus)) {
                    iconHtml = '<span class="ani-pulse">🧺</span>'; status = 'Fertig! Ausräumen';
                    rowStyle = 'animation: pulse-green 2s infinite; border-color: rgba(76, 175, 80, 0.5); background: rgba(76,175,80,0.02);'; titleStyle = 'color: #4CAF50;'; prozent = 100; bar = '#4CAF50';
                    ov = klick(this.probe ? X.live : X.raw);
                } else if (pause) {
                    iconHtml = '<span class="ani-pulse">⏸️</span>'; status = pauseText(X);
                    rowStyle = 'border-color: rgba(255, 152, 0, 0.35); background: rgba(255,152,0,0.02);'; titleStyle = 'color: #ff9800;'; prozent = 100; bar = '#ff9800';
                } else status = `${X.min} Min. | ${X.watt.toFixed(0)}W | ${kwhKurz(X.kwh)}`;
                return `
        <div class="wk-container-box">${ov}<div class="wk-row" style="${rowStyle}">
            <div class="wk-icon-frame">${iconHtml}</div>
            <div class="wk-info">
                <div class="wk-title" style="${titleStyle}">${titel}</div>
                <div class="wk-status">${status}</div>
                <div class="wk-bar-container"><div class="wk-bar" style="width: ${prozent}%; background: ${bar};"></div></div>
            </div>
        </div></div>`;
            };
            if (wm && (an(W.laeuft) || an(W.raus))) html += zeile(W, wm, 'Waschmaschine', '#2196F3', 'rgba(33, 150, 243, 0.35)', '<span class="ani-spin">🌀</span>', 'linear-gradient(90deg, #2196F3, #4CAF50)', 90, wm.grenz, X => `Pause | ${X.min}m | ${kwhKurz(X.kwh)}`);
            if (tr && (an(T.laeuft) || an(T.raus))) html += zeile(T, tr, 'Trockner', '#b33925', 'rgba(179, 57, 37, 0.45)', '<span class="ani-pulse">🔥</span>', 'linear-gradient(90deg, #b33925, #4CAF50)', 100, tr.neustart || 300, X => `Knitterschutz | ${X.watt.toFixed(0)}W | ${X.min}m`);
            html += `</div>`;
        }
        return this.setze(this.z(this.html), html, { type: 'string', role: 'html', name: 'Waschküche Anzeige (HTML für Jarvis)' });
    }

    // ---------- Waschampel (Ruhezustand) ----------
    ampelDaten() {
        const A = this.amp; let p; try { p = JSON.parse(this.val(A.prognose) || 'null'); } catch (e) { p = null; }
        if (!p || !p.watts) return null;
        const tag = off => { const d = new Date(Date.now() + off * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
        const reihe = off => Object.entries(p.watts).filter(([k]) => k.startsWith(tag(off))).map(([k, w]) => ({ t: new Date(k.replace(' ', 'T')).getTime(), w: Number(w) || 0 })).sort((a, b) => a.t - b.t);
        return { heute: reihe(0), morgen: reihe(1), kwhHeute: p.heute, kwhMorgen: p.morgen };
    }
    ampelHtml() {
        const A = this.amp, D = this.ampelDaten(); if (!D || !D.heute.length) return null;
        const jetzt = Date.now(), grenzeW = A.kw * 1000;
        const num = id => { const v = parseFloat(this.val(id)); return isNaN(v) ? null : v; };
        const grid = num(A.grid), bat = num(A.bat), soc = num(A.soc);
        const frei = grid == null ? null : Math.max(0, -grid) + Math.max(0, bat || 0);
        const hm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), hh = t => new Date(t).getHours();
        const kw = w => (w / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        // zusammenhängendes Fenster über der Grenze ab Zeitpunkt t0
        const fenster = (r, t0) => { const ab = r.filter(x => x.t >= t0 - 30 * 60000); const i = ab.findIndex(x => x.w >= grenzeW); if (i < 0) return null; let j = i; while (j + 1 < ab.length && ab[j + 1].w >= grenzeW) j++; return { von: ab[i].t, bis: ab[j].t }; };
        const spitze = r => r.reduce((m, x) => x.w > m.w ? x : m, { w: 0, t: 0 });
        const uhr = t => { const d = new Date(t); return d.getHours() + (d.getMinutes() ? ':' + String(d.getMinutes()).padStart(2, '0') : ''); };
        // beste Zeit: rund um die Spitze (±1,5 Std), innerhalb des Fensters
        const beste = (r, f) => { const sp = spitze(r.filter(x => x.t >= f.von && x.t <= f.bis)); return { von: Math.max(f.von, sp.t - 1.5 * 3600e3), bis: Math.min(f.bis, sp.t + 1.5 * 3600e3) }; };
        const restHeute = D.heute.filter(x => x.t > jetzt), nochSonne = restHeute.some(x => x.w >= grenzeW);
        let farbe, titel, info, label, reihe = D.heute, marke = jetzt, fen = null;
        const infoJetzt = (frei != null ? `☀️ ${kw(frei)} kW frei` : '☀️ –') + (soc != null ? ` · 🔋 ${Math.round(soc)} %` : '');
        if (restHeute.length && ((frei != null && frei >= grenzeW) || (soc != null && soc >= A.soc0 && nochSonne))) {
            fen = fenster(D.heute, jetzt) || { von: jetzt, bis: jetzt };
            if (fen.von > jetzt) fen.von = jetzt;
            farbe = '#4CAF50'; titel = 'Jetzt waschen'; info = infoJetzt;
            label = fen.bis > jetzt ? `Sonne reicht bis ca. ${hm(fen.bis)}` : 'Überschuss jetzt nutzen';
        } else if (nochSonne) {
            const f = fenster(D.heute, jetzt); fen = beste(D.heute, f);
            farbe = '#ffc107'; titel = `Besser ab ${uhr(f.von)} Uhr`; info = infoJetzt.replace(' frei', '').replace('☀️ ', '☀️ jetzt ');
            label = `beste Zeit ${uhr(fen.von)}–${uhr(fen.bis)} Uhr`;
        } else if (restHeute.length && spitze(restHeute).w > 0) {
            const sp = spitze(D.heute);
            farbe = '#ef5350'; titel = 'Heute wenig Sonne'; info = `☀️ Prognose ${String(D.kwhHeute ?? '–').replace('.', ',')} kWh · Netzstrom`;
            label = `max. ${kw(sp.w)} kW um ${hh(sp.t)} Uhr`; fen = { von: sp.t - 45 * 60000, bis: sp.t + 45 * 60000 };
        } else {
            // abends / nachts: Blick auf morgen
            reihe = D.morgen; marke = null; fen = reihe.length ? fenster(reihe, 0) : null;
            if (fen) { const f = fen; fen = beste(reihe, f); farbe = '#ffc107'; titel = `Morgen ab ${uhr(f.von)} Uhr`; label = `beste Zeit morgen ${uhr(fen.von)}–${uhr(fen.bis)} Uhr`; }
            else { const sp = spitze(reihe); farbe = '#ef5350'; titel = 'Morgen wenig Sonne'; label = sp.w ? `max. ${kw(sp.w)} kW um ${hh(sp.t)} Uhr` : 'keine Prognose für morgen'; if (sp.w) fen = { von: sp.t - 45 * 60000, bis: sp.t + 45 * 60000 }; }
            info = `☀️ morgen ${String(D.kwhMorgen ?? '–').replace('.', ',')} kWh` + (soc != null ? ` · 🔋 ${Math.round(soc)} %` : '');
        }
        // Sonnenkurve 6–20 Uhr
        const Wd = 380, Hd = 26, t6 = r => { const d = new Date(r.length ? r[0].t : jetzt); d.setHours(6, 0, 0, 0); return d.getTime(); };
        const T0 = t6(reihe), sx = t => Math.max(0, Math.min(Wd, (t - T0) / (14 * 3600e3) * Wd)), maxW = Math.max(6000, ...reihe.map(x => x.w)), sy = w => Hd - 2 - w / maxW * (Hd - 4);
        const pts = reihe.filter(x => x.t >= T0 && x.t <= T0 + 14 * 3600e3).map(x => `${sx(x.t).toFixed(1)},${sy(x.w).toFixed(1)}`).join(' ');
        const svg = `<svg viewBox="0 0 ${Wd} ${Hd}" width="100%" height="${Hd}" preserveAspectRatio="none" style="display:block">`
            + (fen ? `<rect x="${sx(fen.von).toFixed(1)}" y="0" width="${Math.max(4, sx(fen.bis) - sx(fen.von)).toFixed(1)}" height="${Hd}" fill="${farbe}" opacity=".13" rx="3"/>` : '')
            + (pts ? `<polygon points="0,${Hd} ${pts} ${Wd},${Hd}" fill="rgba(255,193,7,.18)"/><polyline points="${pts}" fill="none" stroke="#ffc107" stroke-width="1.3"/>` : '')
            + (marke != null ? `<line x1="${sx(marke).toFixed(1)}" x2="${sx(marke).toFixed(1)}" y1="0" y2="${Hd}" stroke="#fff" stroke-width="1" opacity=".7"/>` : '') + '</svg>';
        // unten links: Pflege fällig oder letzter Lauf
        const tr = this.geraete.find(g => g.key === 'tr'), pfl = tr ? parseInt(this.val(this.g(tr, 'Pflege_Laeufe')), 10) || 0 : 0;
        let links = '';
        if (tr && pfl >= A.pflegeNach) {
            const id = this.g(tr, 'Pflege_Laeufe');
            links = `<a href="#" style="color:#ffb74d;text-decoration:none" onclick="new Image().src='http://' + window.location.hostname + ':8087/set/${id}?value=0'; return false;">🧽 Trockner: Flusensieb reinigen <span style="color:#8a8a8a">· ${pfl} Läufe</span></a>`;
        } else {
            const letzte = this.geraete.map(g => { let l = null; try { l = JSON.parse(this.val(this.g(g, 'Letzter_Lauf')) || 'null'); } catch (e) { l = null; } return l && l.ende ? Object.assign({ g }, l) : null; }).filter(Boolean).sort((a, b) => b.ende - a.ende)[0];
            if (letzte) {
                const d = new Date(letzte.ende), heute = new Date(), gestern = new Date(Date.now() - 864e5);
                const wann = d.toDateString() === heute.toDateString() ? 'heute' : d.toDateString() === gestern.toDateString() ? 'gestern' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
                const dauer = `${Math.floor(letzte.min / 60)}:${String(letzte.min % 60).padStart(2, '0')} h`;
                links = `${letzte.g.key === 'tr' ? '🔥' : '🌀'} zuletzt ${wann} ${hm(letzte.ende)} · ${dauer}${letzte.kwh != null ? ' · ' + String(letzte.kwh).replace('.', ',') + ' kWh' : ''}`;
            }
        }
        const wasser = num(A.wasser), ww = num(this.ww.temp);
        const rechts = [wasser != null ? `💧 ${Math.round(wasser)} l` : '', ww != null ? `🚿 ${ww.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C` : ''].filter(Boolean).join(' · ');
        return `
        <style>
            .wk-ruhe { width: 100%; min-height: 95px; padding: 6px 10px; box-sizing: border-box; font-family: Roboto, sans-serif; font-size: 11px; line-height: 1.3; color: #fff; display: flex; flex-direction: column; justify-content: center; }
            .wk-r1 { display: flex; align-items: center; gap: 7px; }
            .wk-amp { width: 9px; height: 9px; border-radius: 5px; flex: none; }
            .wk-r1 b { font-size: 12.5px; letter-spacing: 0.2px; }
            .wk-inf { margin-left: auto; color: #bbb; font-size: 10.5px; white-space: nowrap; }
            .wk-r2 { margin: 4px 0 3px; }
            .wk-lbl { display: flex; justify-content: space-between; font-size: 9px; color: #6d6d6d; margin-top: 1px; }
            .wk-lbl span:nth-child(2) { font-weight: bold; }
            .wk-r3 { display: flex; justify-content: space-between; gap: 8px; color: #9a9a9a; font-size: 10.5px; white-space: nowrap; overflow: hidden; }
            .wk-r3 span:last-child { color: #8a8a8a; }
        </style>
        <div class="wk-ruhe">
            <div class="wk-r1"><span class="wk-amp" style="background: ${farbe}; box-shadow: 0 0 8px ${farbe};"></span><b style="color: ${farbe};">${titel}</b><span class="wk-inf">${info}</span></div>
            <div class="wk-r2">${svg}<div class="wk-lbl"><span>6</span><span style="color: ${farbe};">${label}</span><span>20 Uhr</span></div></div>
            <div class="wk-r3"><span>${links}</span><span>${rechts}</span></div>
        </div>`;
    }

    // ---------- Spülmaschine (Home Connect) ----------
    spIds() { const D = this.sp.dev; return { rest: `${D}.programs.active.options.BSH_Common_Option_RemainingProgramTime`, op: `${D}.status.BSH_Common_Status_OperationState`, tuer: `${D}.status.BSH_Common_Status_DoorState` }; }
    async spuelen() {
        const I = this.spIds(), S = this.sp, min = this.z(`${S.ordner}.Spülmaschine`), txt = this.z(`${S.ordner}.Fortschritt_Prozent`);
        const pools = String(this.val(I.op) || '').toLowerCase();
        const tuerText = String(this.val(I.tuer) || '').toLowerCase().includes('open') ? 'Offen' : 'Geschlossen';
        if (pools.includes('inactive') || pools.includes('ready') || pools === '' || pools.includes('finished')) {
            S.max = 0; await this.setze(min, 0); return this.setze(txt, `Tür: ${tuerText}`);
        }
        let sek = 0; const r = this.val(I.rest); if (r > 0) sek = parseInt(r, 10);
        if (S.max === 0 && sek > 0) S.max = sek;
        if (sek > S.max) S.max = sek;
        const minuten = Math.ceil(sek / 60);
        await this.setze(min, minuten);
        if (S.max > 0) {
            const p = Math.max(0, Math.min(100, Math.round((S.max - sek) / S.max * 100))), offen = tuerText === 'Offen' ? ' | OFFEN' : '';
            if (p === 0 || sek === S.max) return this.setze(txt, `Startet... | ⏱️ ${minuten}m${offen}`);
            const voll = Math.round(p / 100 * 15);
            return this.setze(txt, `⏱️ ${minuten}m | ${'■'.repeat(voll)}${'□'.repeat(15 - voll)} (${p}%)${offen}`);
        }
    }
    async spStart() {
        const I = this.spIds(), S = this.sp;
        await this.abo(S.dev + '.*');
        await this.startwert(`${S.ordner}.Spülmaschine`, { type: 'number', role: 'value', unit: 'min', name: 'Spülmaschine Restzeit', def: 0 });
        await this.startwert(`${S.ordner}.Fortschritt_Prozent`, { type: 'string', role: 'text', name: 'Spülmaschine Fortschritt Text', def: '' });
        const lauf = () => this.spuelen().catch(e => this.log('Spülmaschine: ' + e.message, 'warn'));
        this.on(I.rest, lauf); this.on(I.tuer, lauf);
        this.on(I.op, o => { const s = String(o.state.val || '').toLowerCase(); if (s.includes('run') && !s.includes('finished')) S.max = parseInt(this.val(I.rest), 10) || 0; lauf(); });
        this.nachher(lauf, 2000);
    }

    // ---------- Diagnose: Leistungsspitzen ----------
    async diagStart() {
        const D = this.diag;
        for (const g of this.geraete) {
            const mx = this.z(`${D.ordner}.${g.name}_Spitze_Watt`), mn = this.z(`${D.ordner}.${g.name}_Minimum_Watt`);
            await this.startwert(`${D.ordner}.${g.name}_Spitze_Watt`, { type: 'number', role: 'value', unit: 'W', name: `${g.name} höchste Watt-Spitze`, def: 0 });
            await this.startwert(`${D.ordner}.${g.name}_Minimum_Watt`, { type: 'number', role: 'value', unit: 'W', name: `${g.name} tiefster Watt-Wert im Betrieb`, def: 0 });
            this.on(g.power, o => {
                const w = parseFloat(o.state.val) || 0, max = parseFloat(this.val(mx)) || 0; let min = parseFloat(this.val(mn)) || 0;
                if (w > D.min) { if (min === 0) min = w; if (w > max) this.setze(mx, Math.round(w)); if (w < min) this.setze(mn, Number(w.toFixed(1))); }
                else if (max > 0) { this.log(`Diagnose ${g.name}: letzter Lauf max ${max} W, min ${min} W`); this.setze(mx, 0); this.setze(mn, 0); }
            });
        }
    }

    async start() {
        if (!this.geraete.length && !this.sp) { this.log('weder Waschmaschine/Trockner noch Spülmaschine eingetragen', 'error'); return false; }
        for (const g of this.geraete) { await this.abo(g.power); if (g.energy) await this.abo(g.energy); await this.abo(`${g.ordner}.*`); }
        if (this.probe) await this.abo(this.PP + '.*');
        for (const id of Object.values(this.ww)) if (id) { await this.abo(id); this.on(id, () => this.zeichnen()); }
        if (this.amp) {
            for (const id of [this.amp.prognose, this.amp.grid, this.amp.bat, this.amp.soc, this.amp.wasser]) if (id) await this.abo(id);
            this.on(this.amp.prognose, () => this.zeichnen());
            for (const g of this.geraete) { await this.abo(this.g(g, 'Pflege_Laeufe')); this.on(this.g(g, 'Pflege_Laeufe'), () => this.zeichnen()); }
            this.minutenTakt(() => this.zeichnen());   // Überschuss und Uhrzeit: einmal pro Minute neu
        }
        await this.abo(this.html);
        for (const g of this.geraete) await this.geraetStart(g);
        if (this.diag && this.geraete.length) await this.diagStart();
        if (this.sp) await this.spStart();
        if (this.geraete.length) this.zeichnen();
        if (this.probe) this.minutenTakt(() => this.vergleichen([
            ...this.geraete.flatMap(g => [[g.name, this.g(g, g.stName), `${g.ordner}.${g.stName}`], [g.name + ' auszuräumen', this.g(g, 'Auszuraeumen'), `${g.ordner}.Auszuraeumen`]]),
            ...(this.sp ? [['Spülmaschine', this.z(`${this.sp.ordner}.Spülmaschine`), `${this.sp.ordner}.Spülmaschine`]] : []),
        ], this.PP + '.Vergleich'));
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schreibt nach ' + this.PP + ', keine Alexa-Ansagen)' : ''} · ${[...this.geraete.map(g => g.name), this.sp ? 'Spülmaschine' : ''].filter(Boolean).join(', ')}`);
        return true;
    }
    async stop() { this.geraete.forEach(g => this.zaehlerStopp(g)); await super.stop(); }
}

/** Einstellungen aus den bisherigen Scripts lesen */
function haushaltAusScripten(q) {
    const s = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*['\`]([^'\`]*)['\`]`).exec(src || ''); return m ? m[1] : undefined; };
    const z = (src, n) => { const m = new RegExp(`const\\s+${n}\\s*=\\s*([\\d.]+)`).exec(src || ''); return m ? Number(m[1]) : undefined; };
    const n = {}, set = (k, v) => { if (v !== undefined && v !== '') n[k] = v; };
    const ordner = id => id ? id.replace(/\.[^.]+$/, '') : undefined;
    if (q.wm) { set('wmPower', s(q.wm, 'ID_POWER')); set('wmEnergy', s(q.wm, 'ID_ENERGY')); set('wmOrdner', ordner(s(q.wm, 'ID_WM_STATE'))); set('wmGrenzW', z(q.wm, 'GRENZWERT_WATT')); set('wmWarteMin', z(q.wm, 'WARTEZEIT_MINUTEN')); set('hhAlexa', s(q.wm, 'ID_ALEXA')); }
    if (q.tr) { set('trPower', s(q.tr, 'ID_POWER')); set('trEnergy', s(q.tr, 'ID_ENERGY')); set('trOrdner', ordner(s(q.tr, 'ID_TROCKNER_STATE'))); set('trGrenzW', z(q.tr, 'GRENZWERT_WATT')); set('trNeustartW', z(q.tr, 'NEUSTART_WATT')); set('trWarteMin', z(q.tr, 'WARTEZEIT_MINUTEN')); if (!n.hhAlexa) set('hhAlexa', s(q.tr, 'ID_ALEXA')); }
    if (q.wk) { set('hhHtml', s(q.wk, 'ID_ZIEL_HTML')); set('hhWwTemp', s(q.wk, 'ID_WW_IST_TEMP')); set('hhWwSommer', s(q.wk, 'ID_WW_SOMMER')); set('hhWwPumpe', s(q.wk, 'ID_WW_PUMPE'));
        if (!n.wmPower) set('wmPower', s(q.wk, 'ID_WM_WATT')); if (!n.trPower) set('trPower', s(q.wk, 'ID_TR_WATT')); }
    if (q.sp) { set('spGeraet', s(q.sp, 'deviceId')); set('spOrdner', ordner(s(q.sp, 'dpAnzeigeMinuten'))); }
    if (q.diag) { const b = s(q.diag, 'DP_BASE'); if (b) set('hhDiagOrdner', b.replace(/\.$/, '')); set('hhDiagMinW', z(q.diag, 'MIN_BETRIEBS_WATT')); }
    return n;
}
module.exports = { Haushalt, haushaltAusScripten };
