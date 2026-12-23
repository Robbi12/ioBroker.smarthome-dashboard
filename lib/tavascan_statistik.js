'use strict';
/*
 * Tavascan-Statistik – Schritt 6d (vorher Script „Tavascan_Statistiken“)
 *  Ladesession (kWh, €, Dauer, Ersparnis), Monat / Vormonat / gesamt, Ladeleistung, Strompreis, Reichweite,
 *  Ladegeschwindigkeit in km/h, Texte/HTML für die alten Jarvis-Kacheln, Weiterleitung mode_set / limitSoc_set an evcc.
 * Probebetrieb: Zähler übernehmen beim ersten Start den Stand des Scripts und zählen unter
 * smarthome-dashboard.<inst>.probe.Tavascan parallel mit; an evcc wird nichts gesendet.
 */
const { Basis, zahl } = require('./basis');

const DPS = {   // relativer Name → [Standard, common]
    SoC: [0, { type: 'number', role: 'value.battery', unit: '%', name: 'Batterieladestand SoC' }],
    ChargePower: [0, { type: 'number', role: 'value.power', unit: 'kW', name: 'Aktuelle Ladeleistung' }],
    EnergieLadesession: [0, { type: 'number', role: 'value', unit: 'kWh', name: 'Energie aktuelle Ladesession' }],
    PreisLadesession: [0, { type: 'number', role: 'value', unit: '€', name: 'Preis aktuelle Ladesession' }],
    kWh_Monat_Aktuell: [0, { type: 'number', role: 'value', unit: 'kWh', name: 'Geladene kWh aktueller Monat' }],
    Kosten_Monat_Aktuell: [0, { type: 'number', role: 'value', unit: '€', name: 'Ladekosten aktueller Monat' }],
    kWh_Monat_Vormonat: [0, { type: 'number', role: 'value', unit: 'kWh', name: 'Geladene kWh Vormonat' }],
    Kosten_Monat_Vormonat: [0, { type: 'number', role: 'value', unit: '€', name: 'Ladekosten Vormonat' }],
    kWh_bis_Vormonat: [0, { type: 'number', role: 'value', unit: 'kWh', name: 'Historische kWh bis Vormonat' }],
    Kosten_bis_Vormonat: [0, { type: 'number', role: 'value', unit: '€', name: 'Historische Kosten bis Vormonat' }],
    Gesamt: [0, { type: 'number', role: 'value', unit: '€', name: 'Gesamtkosten Laden' }],
    Gesamt_kWh: [0, { type: 'number', role: 'value', unit: 'kWh', name: 'Geladene kWh Gesamt' }],
    Aktueller_Strompreis: [0, { type: 'number', role: 'value', unit: '€/kWh', name: 'Aktueller Strompreis aus evcc' }],
    mode_set: ['now', { type: 'string', role: 'value', write: true, name: 'evcc-Modus (Tunnel)' }],
    limitSoc_set: [90, { type: 'number', role: 'value', unit: '%', write: true, name: 'evcc-Ladelimit (Tunnel)' }],
    DauerLadesession: ['', { type: 'string', role: 'value', name: 'Dauer aktuelle Ladesession' }],
    Dauer_Monat_Aktuell: [0, { type: 'number', role: 'value', unit: 'Min', name: 'Ladedauer aktueller Monat' }],
    Dauer_Monat_Vormonat: [0, { type: 'number', role: 'value', unit: 'Min', name: 'Ladedauer Vormonat' }],
    Jarvis_Ladedauer_Kombiniert: ['', { type: 'string', role: 'value', name: 'Ladedauer-Text' }],
    Reichweite_km: [0, { type: 'number', role: 'value', unit: 'km', name: 'Aktuelle Reichweite' }],
    Ladegeschwindigkeit_kmh: [0, { type: 'number', role: 'value', unit: 'km/h', name: 'Ladegeschwindigkeit' }],
    Ersparnis_Ladesession: [0, { type: 'number', role: 'value', unit: '€', name: 'Ersparnis aktuelle Ladesession' }],
    Anzeige_Ersparnis_HTML: ['', { type: 'string', role: 'value', name: 'HTML Ersparnis' }],
    Anzeige_Reichweite_HTML: ['', { type: 'string', role: 'value', name: 'HTML Reichweite' }],
    Anzeige_Geschwindigkeit_HTML: ['', { type: 'string', role: 'value', name: 'HTML Geschwindigkeit' }],
};
const sauber = v => { if (v == null || v === '') return 0; if (typeof v === 'number') return v; const p = parseFloat(String(v).replace(',', '.').replace(/[^0-9.]/g, '')); return isNaN(p) ? 0 : p; };
const r2 = x => parseFloat(x.toFixed(2));
function dauerText(s) {
    if (s < 60) return '0 Minuten';
    const m = Math.floor(s / 60), h = Math.floor(m / 60), mm = m % 60, ht = h === 1 ? 'Stunde' : 'Stunden', mt = mm === 1 ? 'Minute' : 'Minuten';
    return h > 0 ? (mm === 0 ? `${h} ${ht}` : `${h} ${ht} ${mm} ${mt}`) : `${mm} ${mt}`;
}

class TavascanStatistik extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Tavascan-Statistik');
        this.probe = cfg.statProbe !== false;
        this.live = (cfg.tavPrefix || '0_userdata.0.Tavascan').replace(/\.$/, '');
        this.P = this.probe ? `${adapter.namespace}.probe.Tavascan` : this.live;
        const m = cfg.tavMqtt || 'mqtt.1', lp = `${m}.evcc.loadpoints.${zahl(cfg.tavLadepunkt, 1)}`;
        this.e = { connected: lp + '.connected', power: lp + '.chargePower', kwh: lp + '.chargedEnergy', preis: lp + '.sessionPrice', charging: lp + '.charging',
            modeSet: lp + '.mode.set', limitSet: lp + '.limitSoc.set', mode: lp + '.mode', limit: lp + '.limitSoc', grid: `${m}.evcc.site.tariffs.grid`,
            vwSoc: cfg.tavVwSoc || '', vwRange: cfg.statVwReichweite || '' };
        this.socSchreiben = !cfg.tavAktiv;   // läuft die Ladesteuerung im Adapter, pflegt sie den Ladestand
        this.hausPreis = zahl(cfg.statHausPreis, 0.2582); this.kmProKwh = zahl(cfg.statKmProKwh, 6); this.kmProProzent = zahl(cfg.statKmProProzent, 4.5);
        this.takt = zahl(cfg._statTakt, 1);
        this.lastKwh = 0; this.lastPreis = 0; this.sek = 0; this.iv1 = null;
    }
    d(k) { return `${this.P}.${k}`; }
    n(k) { return sauber(this.val(this.d(k))); }
    an(id) { const v = this.val(id), s = String(v).toLowerCase(); return v === true || v === 1 || v === '1' || s === 'true' || s === 'c' || s === 'connected'; }
    async startwert(k) {
        const [def, common] = DPS[k], id = this.d(k);
        if (this.val(id) != null) { if (!this.da.has(id)) await this.setze(id, this.val(id), common); return; }
        const live = this.probe ? this.val(`${this.live}.${k}`) : null;
        await this.setze(id, live != null ? live : def, common);
    }
    async km() {
        const power = this.n('ChargePower'), rr = this.val(this.e.vwRange);
        const reich = rr != null && rr !== '' ? Math.round(parseFloat(rr)) : Math.round(this.n('SoC') * this.kmProProzent);
        await this.setze(this.d('Reichweite_km'), reich);
        await this.setze(this.d('Anzeige_Reichweite_HTML'), `<span style="font-size: 1.4rem; font-weight: 500;">🚗 ${reich} km</span>`);
        if (this.an(this.e.charging) && power > 0.5) {
            const kmh = Math.round(power * this.kmProKwh);
            await this.setze(this.d('Ladegeschwindigkeit_kmh'), kmh);
            await this.setze(this.d('Anzeige_Geschwindigkeit_HTML'), `<span style="font-size: 1.4rem; color: #ff9800; font-weight: 500;">⚡ ${kmh} km/h</span>`);
        } else {
            await this.setze(this.d('Ladegeschwindigkeit_kmh'), 0);
            await this.setze(this.d('Anzeige_Geschwindigkeit_HTML'), '<span style="font-size: 1.4rem; color: #888888;">💤 0 km/h</span>');
        }
    }
    async ersparnis() {
        const e = Math.max(0, this.n('EnergieLadesession') * this.hausPreis - this.n('PreisLadesession')), f = e > 0 ? r2(e) : 0;
        await this.setze(this.d('Ersparnis_Ladesession'), f);
        await this.setze(this.d('Anzeige_Ersparnis_HTML'), f > 0 ? `<span style="font-size: 1.4rem; color: #4caf50; font-weight: bold;">&#128176; ${f.toFixed(2)} €</span>` : '<span style="font-size: 1.4rem; color: #888888;">&#128176; 0.00 €</span>');
    }
    async summen() {
        await this.setze(this.d('Gesamt_kWh'), r2(this.n('kWh_bis_Vormonat') + this.n('kWh_Monat_Aktuell')));
        await this.setze(this.d('Gesamt'), r2(this.n('Kosten_bis_Vormonat') + this.n('Kosten_Monat_Aktuell')));
    }
    async dauer() {
        if (this.an(this.e.charging)) {
            if (this.iv1) return;
            if (this.sek === 0) await this.setze(this.d('DauerLadesession'), '0 Minuten');
            this.iv1 = setInterval(async () => {
                if (this.gestoppt) return clearInterval(this.iv1);
                this.sek++;
                const t = dauerText(this.sek);
                await this.setze(this.d('DauerLadesession'), t);
                await this.setze(this.d('Jarvis_Ladedauer_Kombiniert'), this.sek >= 60 ? 'Aktuelle Ladung: ' + t : 'Aktuelle Ladung: startet...');
                await this.km();
                if (this.sek % 60 === 0) await this.setze(this.d('Dauer_Monat_Aktuell'), (parseInt(this.val(this.d('Dauer_Monat_Aktuell')), 10) || 0) + 1);
            }, 1000 * this.takt);
        } else {
            if (this.iv1) { clearInterval(this.iv1); this.iv1 = null; }
            const t = this.val(this.d('DauerLadesession'));
            if (t && !String(t).includes('startet')) await this.setze(this.d('Jarvis_Ladedauer_Kombiniert'), 'Letzte Ladung: ' + String(t).replace(/<[^>]*>/g, '').replace(/^(⚡ )?Aktuelle Ladung: /, ''));
            else { await this.setze(this.d('Jarvis_Ladedauer_Kombiniert'), 'Letzte Ladung: 0 Minuten'); await this.setze(this.d('DauerLadesession'), '0 Minuten'); }
            await this.km();
        }
    }
    async energie(v) {
        const raw = parseFloat(v) || 0, kwh = raw > 200 ? raw / 1000 : raw;
        if (kwh === 0) { this.lastKwh = 0; return; }
        if (this.lastKwh === 0) { this.lastKwh = kwh; return; }
        const delta = kwh - this.lastKwh;
        this.lastKwh = kwh;
        if (delta < 0 || delta > 5) return;
        await this.setze(this.d('EnergieLadesession'), r2(this.n('EnergieLadesession') + delta));
        if (delta > 0) { await this.setze(this.d('kWh_Monat_Aktuell'), r2(this.n('kWh_Monat_Aktuell') + delta)); await this.summen(); await this.ersparnis(); }
    }
    async preis(v) {
        const p = parseFloat(v) || 0;
        if (p === 0) { this.lastPreis = 0; return; }
        if (this.lastPreis === 0) { this.lastPreis = p; return; }
        const delta = p - this.lastPreis;
        this.lastPreis = p;
        if (delta < 0 || delta > 0.5) return;
        await this.setze(this.d('PreisLadesession'), r2(this.n('PreisLadesession') + delta));
        if (delta > 0) { await this.setze(this.d('Kosten_Monat_Aktuell'), r2(this.n('Kosten_Monat_Aktuell') + delta)); await this.summen(); await this.ersparnis(); }
    }
    async monatswechsel() {
        const mk = this.n('kWh_Monat_Aktuell'), me = this.n('Kosten_Monat_Aktuell');
        await this.setze(this.d('kWh_bis_Vormonat'), r2(this.n('kWh_bis_Vormonat') + mk));
        await this.setze(this.d('Kosten_bis_Vormonat'), r2(this.n('Kosten_bis_Vormonat') + me));
        await this.setze(this.d('kWh_Monat_Vormonat'), r2(mk)); await this.setze(this.d('Kosten_Monat_Vormonat'), r2(me));
        await this.setze(this.d('Dauer_Monat_Vormonat'), parseInt(this.val(this.d('Dauer_Monat_Aktuell')), 10) || 0);
        await this.setze(this.d('kWh_Monat_Aktuell'), 0); await this.setze(this.d('Kosten_Monat_Aktuell'), 0); await this.setze(this.d('Dauer_Monat_Aktuell'), 0);
        this.lastKwh = 0; this.lastPreis = 0;
        await this.summen();
        this.log(`Monatswechsel: Vormonat ${mk.toFixed(2)} kWh, ${me.toFixed(2)} €`);
    }
    async start() {
        const E = this.e;
        await this.abo(this.P + '.*'); if (this.probe) await this.abo(this.live + '.*');
        for (const id of Object.values(E)) if (id && !/\.set$/.test(id)) await this.abo(id);
        for (const k of Object.keys(DPS)) if (k !== 'SoC' || this.socSchreiben || this.probe) await this.startwert(k);
        const raw = parseFloat(this.val(E.kwh)) || 0; this.lastKwh = raw > 200 ? raw / 1000 : raw; this.lastPreis = parseFloat(this.val(E.preis)) || 0;
        const ne = (id, fn) => { if (id) this.on(id, o => { if (o.state.val == null || (o.oldState && o.oldState.val === o.state.val)) return; fn(o); }); };
        ne(E.charging, () => this.dauer());
        ne(E.connected, async o => {
            if (!this.an(E.connected)) return;
            this.log('Auto angesteckt – Ladesession zurückgesetzt');
            await this.setze(this.d('EnergieLadesession'), 0); await this.setze(this.d('PreisLadesession'), 0); await this.setze(this.d('Ersparnis_Ladesession'), 0);
            this.sek = 0; this.lastKwh = 0; this.lastPreis = 0;
        });
        ne(E.vwSoc, async o => { if (this.socSchreiben) await this.setze(this.d('SoC'), Math.round(parseFloat(o.state.val) || 0)); await this.km(); });
        ne(E.vwRange, () => this.km());
        ne(E.power, async o => { const raw = parseFloat(o.state.val) || 0; await this.setze(this.d('ChargePower'), r2(raw > 100 ? raw / 1000 : raw)); await this.km(); });
        ne(E.grid, o => this.setze(this.d('Aktueller_Strompreis'), parseFloat((parseFloat(o.state.val) || 0).toFixed(4))));
        ne(E.kwh, o => this.energie(o.state.val));
        ne(E.preis, o => this.preis(o.state.val));
        // Tunnel: Dashboard schreibt mode_set / limitSoc_set → evcc; evcc meldet zurück
        const tunnel = (rel, ziel, wert) => this.on(`${this.live}.${rel}`, o => {
            if (o.state.ack || o.state.val == null) return;
            const v = wert(o.state.val);
            if (this.probe) this.log(`Probe: würde ${ziel.replace(/^.*loadpoints\.\d+\./, 'evcc ')} auf "${v}" setzen`); else this.schalte(ziel, v);
        });
        tunnel('mode_set', E.modeSet, v => String(v).toLowerCase().trim());
        tunnel('limitSoc_set', E.limitSet, v => parseInt(v, 10) || 100);
        ne(E.mode, o => { if (o.state.ack) this.setze(this.d('mode_set'), String(o.state.val)); });
        ne(E.limit, o => { if (o.state.ack) this.setze(this.d('limitSoc_set'), parseInt(o.state.val, 10)); });
        this.minutenTakt((h, m, wt, dt) => { if (dt.getDate() === 1 && h === 0 && m === 1) this.monatswechsel(); });
        await this.dauer(); await this.km(); await this.ersparnis(); await this.summen();
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (zählt unter ' + this.P + ' mit, sendet nichts an evcc)' : ''} · Monat ${this.n('kWh_Monat_Aktuell').toFixed(2)} kWh / ${this.n('Kosten_Monat_Aktuell').toFixed(2)} € · gesamt ${this.n('Gesamt_kWh').toFixed(2)} kWh${this.socSchreiben ? '' : ' · Ladestand pflegt die Ladesteuerung'}`);
        return true;
    }
    async stop() { if (this.iv1) clearInterval(this.iv1); await super.stop(); }
}

/** Einstellungen aus dem Script „Tavascan_Statistiken“ */
function statistikAusScript(src) {
    const n = {};
    const vw = /const\s+VW_ADAPTER_BASE\s*=\s*'([^']+)'/.exec(src);
    if (vw) { n.tavVwSoc = vw[1] + 'statustibber.soc'; n.statVwReichweite = vw[1] + 'statustibber.rangeKm'; }
    const p = /const\s+HAUSHALTS_STROMPREIS\s*=\s*([\d.]+)/.exec(src); if (p) n.statHausPreis = Number(p[1]);
    const k = /currentPower\s*\*\s*([\d.]+)/.exec(src); if (k) n.statKmProKwh = Number(k[1]);
    const r = /currentSoc\s*\*\s*([\d.]+)/.exec(src); if (r) n.statKmProProzent = Number(r[1]);
    const b = /const\s+BASE_PATH\s*=\s*'([^']+)'/.exec(src); if (b) n.tavPrefix = b[1].replace(/\.$/, '');
    return n;
}
module.exports = { TavascanStatistik, statistikAusScript, dauerText };
