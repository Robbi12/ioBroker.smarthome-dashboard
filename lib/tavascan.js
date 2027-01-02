'use strict';
/*
 * Tavascan-Ladesteuerung – Schritt 4c (vorher Script „Tavascan_Ladesteuerung“), steuert evcc per MQTT
 *  • Anstecken: 2 Min „Wachrütteln“ (now / 100 %), danach Winter-Zwangsladung bis 50 % (now) oder PV-Modus;
 *    war „Min+PV“ gewählt, bleibt es bei minpv
 *  • Ladestand: evcc-Wert beim Laden, sonst VW-Cloud → Anzeige-Datenpunkt; Meldung bei erreichtem Limit
 *  • Hysterese mit dem Hausspeicher: Min+PV → pv, wenn der Speicher zu leer wird, und zurück, wenn er sich erholt
 *  • Vampir-Schutz: Speicher ≤ 15 % → evcc „off“, ab 25 % wieder „pv“
 *  • Abstecken (wie im alten Script): sofort „off / 100 %“, damit die Relais der Wallbox abfallen – evccs Standardwerte (PV / 20 %)
 *    werden überschrieben; meldet evcc innerhalb 1 Min wieder „angesteckt“ (kurzer Aussetzer), kommt die vorherige Einstellung zurück;
 *    nach 5 Min Zusammenfassung (Telegram) und Standby „now / 100 %“, damit der Tavascan beim nächsten Anstecken sofort volle Leistung bekommt;
 *    nimmt evcc den Standby nicht an, wird es alle 5 Min weiter versucht
 *  • Vampir-Schutz erst, wenn der niedrige Speicherstand 3 Min anhält; ungültige Werte (evcc-Störung) werden ignoriert
 * Probebetrieb: rechnet alles mit, sendet aber nichts an evcc und nichts an Telegram – „Probe: würde …“ im Log.
 */
const { Basis, zahl } = require('./basis');

class Tavascan extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Tavascan');
        this.probe = cfg.tavProbe !== false;
        const lp = `${cfg.tavMqtt || 'mqtt.1'}.evcc.loadpoints.${zahl(cfg.tavLadepunkt, 1)}`;
        const live = (cfg.tavPrefix || '0_userdata.0.Tavascan').replace(/\.$/, '');
        this.live = live;
        this.dp = {
            connected: lp + '.connected', modeSet: lp + '.mode.set', mode: lp + '.mode', limitSet: lp + '.limitSoc.set', limit: lp + '.limitSoc',
            always: lp + '.alwaysCharge', evccSoc: lp + '.vehicleSoc', charging: lp + '.charging',
            batSoc: cfg.tavBatSoc || `${cfg.tavMqtt || 'mqtt.1'}.evcc.site.battery.devices.1.soc`,
            vwSoc: cfg.tavVwSoc || '',
            soc: (this.probe ? `${adapter.namespace}.probe.Tavascan` : live) + '.SoC',
            kwh: live + '.EnergieLadesession', preis: live + '.PreisLadesession', dauer: live + '.DauerLadesession',
        };
        this.c = {
            telegram: cfg.tavTelegram === undefined ? 'telegram.0' : cfg.tavTelegram,
            verz: zahl(cfg.tavVerzMin, 5), anlade: zahl(cfg.tavAnladeMin, 2), standardLimit: zahl(cfg.tavLimit, 90),
            winterSoc: zahl(cfg.tavWinterSoc, 50), winterMonate: String(cfg.tavWinterMonate || '11, 12, 1, 2, 3').split(/[,;\s]+/).map(Number).filter(Boolean),
            ausW: zahl(cfg.tavAusWinter, 55), anW: zahl(cfg.tavAnWinter, 70), ausS: zahl(cfg.tavAusSommer, 40), anS: zahl(cfg.tavAnSommer, 55),
            vampAus: zahl(cfg.tavVampirAus, 15), vampAn: zahl(cfg.tavVampirAn, 25), takt: zahl(cfg._tavTakt, 1),
        };
        // Zustand wie im Script
        this.z = { verbunden: false, anlade: false, winter: false, gesperrt: false, hysterese: false, voll: false, gemerktesLimit: this.c.standardLimit };
        this.trennTimer = null; this.standbyTimer = null; this.standbyBis = 0;
    }
    ms(min) { return min * 60000 * this.c.takt; }
    s(id) { const v = this.val(id); return v == null ? '' : String(v).toLowerCase().trim(); }
    an(v) { const s = String(v).toLowerCase().trim(); return v === true || v === 1 || s === 'true' || s === 'on' || s === 'connected' || s === '1'; }
    sauber(v) { if (v == null) return 0; return Math.round(parseFloat(String(v).replace(/[^0-9.]/g, '')) || 0); }
    winterzeit() { return this.c.winterMonate.includes(new Date().getMonth() + 1); }

    // ---------- an evcc / Telegram ----------
    senden(id, wert, grund) {
        if (this.probe) return this.log(`Probe: würde ${id.replace(/^.*loadpoints\.\d+\./, 'evcc ')} auf "${wert}" setzen (${grund})`);
        this.log(`evcc: ${id.replace(/^.*loadpoints\.\d+\./, '')} → "${wert}" (${grund})`);
        this.schalte(id, wert);
    }
    modus(m, grund) { m = String(m).toLowerCase().trim(); if (this.s(this.dp.mode) !== m) this.senden(this.dp.modeSet, m, grund); }
    limit(l, grund) { const v = parseInt(l, 10) || 100; if (parseInt(this.val(this.dp.limit), 10) !== v) this.senden(this.dp.limitSet, v, grund); }
    telegram(text) {
        if (!this.c.telegram) return;
        if (this.probe) return this.log(`Probe: würde per Telegram senden: ${text.replace(/\n+/g, ' · ')}`);
        this.a.sendTo(this.c.telegram, 'send', { text });
    }

    // ---------- Ladestand ----------
    // Angesteckt, aber lädt nicht: evcc fragt das Auto dann nicht ab und bleibt auf dem alten Wert stehen
    // (Standverlust im Winter geht verloren) → ist der VW-Cloud-Wert neuer, gilt er.
    laedt() { return this.an(this.val(this.dp.charging)); }
    vwNeuer() { const D = this.dp; if (!D.vwSoc || this.laedt()) return false; const v = this.getState(D.vwSoc), e = this.getState(D.evccSoc);
        return !!(v && this.sauber(v.val) > 0 && (!e || !(this.sauber(e.val) > 0) || (v.lc || v.ts || 0) > (e.lc || e.ts || 0))); }
    autoSoc() {
        if (this.z.verbunden && this.vwNeuer()) return this.sauber(this.val(this.dp.vwSoc));
        if (this.z.verbunden) { const w = this.sauber(this.val(this.dp.evccSoc)); if (w > 0) return w; }
        const a = this.val(this.dp.soc); if (a != null && a > 0) return this.sauber(a);
        return this.sauber(this.val(this.dp.vwSoc));
    }
    winterLaeuft() { return this.z.winter || (this.s(this.dp.mode) === 'now' && parseInt(this.val(this.dp.limit), 10) === this.c.winterSoc); }
    async socSetzen(wert, quelle) {
        if (this.sauber(this.val(this.dp.soc)) === wert && this.val(this.dp.soc) != null) return;
        await this.setze(this.dp.soc, wert, { type: 'number', role: 'value.battery', unit: '%', name: 'Ladestand Tavascan' });
        this.log(`SoC ${quelle}: ${wert} %`);
        this.socGeaendert(wert);
    }
    /** Ladeziel für die Winter-Zwangsladung. evcc vergleicht seinen EIGENEN Ladestand mit dem Ziel – steht der noch auf einem alten,
     *  höheren Wert (z. B. 50 % vom Ausstecken, die VW-Cloud weiß schon 46 %), hält evcc das Ziel für erreicht und lädt nicht.
     *  Dann das Ziel etwas über den evcc-Wert setzen; beendet wird die Winterladung trotzdem bei der Reserve (eigener Ladestand). */
    winterZiel() { const e = this.sauber(this.val(this.dp.evccSoc)); return e >= this.c.winterSoc ? Math.min(100, e + 3) : this.c.winterSoc; }
    /** Lädt gerade oder hat vor Kurzem geladen (der letzte Wert kommt oft kurz nach „charging = false“) */
    kuerzlichGeladen() { return this.laedt() || Date.now() - (this.z.geladenBis || 0) < 15 * 60000 * this.c.takt; }
    uebernehmeEvcc(grund) {
        // evcc kennt den Ladestand nur, solange das Auto angesteckt ist. Beim Ausstecken meldet evcc teils einen falschen Wert (z. B. 100 %).
        if (!this.z.verbunden || this.trennPruef) return;
        const w0 = this.sauber(this.val(this.dp.evccSoc)), akt = this.sauber(this.val(this.dp.soc));
        // steigen kann der Ladestand nur beim Laden – Ausnahme: erste Werte nach dem Anstecken (vielleicht unterwegs geladen)
        if (w0 > akt + 2 && akt > 0 && !this.kuerzlichGeladen() && Date.now() - (this.z.verbundenSeit || 0) > 5 * 60000 * this.c.takt && !this.vwNeuer()) {
            return this.log(`evcc meldet ${w0} %, obwohl nicht geladen wird – ignoriert, Ladestand bleibt ${akt} %`);
        }
        if (this.vwNeuer()) { const v = this.sauber(this.val(this.dp.vwSoc)); return this.socSetzen(v, `VW-Cloud ist aktueller als evcc (${grund})`); }
        const w = this.sauber(this.val(this.dp.evccSoc)); if (w > 0) return this.socSetzen(w, `übernommen (evcc, ${grund})`); }
    socGeaendert(soc) {
        const D = this.dp;
        if (this.z.verbunden && soc >= this.c.winterSoc && this.winterLaeuft()) {
            this.z.winter = false; this.z.anlade = false;
            const ziel = Math.max(this.c.standardLimit, soc, parseInt(this.val(D.limit), 10) || this.c.standardLimit);
            if (this.z.hysterese || this.an(this.val(D.always))) { this.log(`Winter-Reserve (${this.c.winterSoc} %) erreicht – Min+PV aktiv, Limit ${ziel} %`); this.limit(ziel, 'Winterladung → Min+PV bleibt');
                this.telegram(`🔋 Tavascan: Winter-Reserve ${this.c.winterSoc} % erreicht (${soc} %) – lädt jetzt mit Min+PV weiter bis ${ziel} %`); }
            else { this.log(`Winter-Mindestladung erreicht (${soc} %) – schalte auf PV`); this.limit(ziel, 'Winterladung beendet'); this.modus('pv', 'Zwangsladung Ende → pv');
                this.telegram(`🔋 Tavascan: Winter-Reserve ${this.c.winterSoc} % erreicht (${soc} %) – lädt jetzt mit PV-Überschuss weiter bis ${ziel} %`); }
            return;   // das alte Limit (50 %) gilt nicht als „voll“ – im Script kam hier fälschlich „geladen“
        }
        // Winter: Ladestand ist im angesteckten Zustand unter der Reserve – z. B. weil der echte Wert erst nach dem Wachrütteln
        // aus der Cloud kommt (beim Anstecken noch der alte Wert von vor der Fahrt) oder durch Standverlust
        // → Zwangsladung wie beim Anstecken. 3 % Abstand, damit nicht für jedes Prozent nachgeladen wird; „Aus“ und „Sofort“ bleiben unangetastet.
        const m = this.s(D.mode);
        if (this.z.verbunden && this.winterzeit() && m === 'now' && soc > 0 && soc < this.c.winterSoc && !this.z.anlade) {
            const lim = parseInt(this.val(D.limit), 10), e = this.sauber(this.val(D.evccSoc));
            if ((this.z.winter || lim === this.c.winterSoc) && e >= lim && lim < 100) {
                const zl = Math.min(100, e + 3); this.z.winter = true;
                this.log(`Winterladung: evcc kennt noch ${e} % (echt ${soc} %) und hält das Ziel ${lim} % für erreicht → Ladeziel ${zl} %, Ende bei ${this.c.winterSoc} %`);
                this.limit(zl, 'evcc-Ladestand veraltet'); return;
            }
        }
        const unter = this.z.verbunden && this.winterzeit() && soc > 0 && soc <= this.c.winterSoc - 3;
        if (unter && (this.z.anlade || this.z.winter || m === 'off' || m === 'now')) {
            const warum = this.z.anlade ? 'Wachrütteln läuft noch' : this.z.winter ? 'Winterladung läuft schon' : m === 'off' ? 'Modus „Aus“' : 'Modus „Sofort“ lädt ohnehin';
            if (this.z.unterLog !== warum) { this.z.unterLog = warum; this.log(`Winter: Ladestand ${soc} % unter der Reserve – kein Nachladen gestartet (${warum})`); }
        }
        if (unter && !this.z.anlade && !this.z.winter && m !== 'off' && m !== 'now') {
            this.z.unterLog = '';
            this.log(`Winter: Ladestand jetzt ${soc} %, unter der Reserve von ${this.c.winterSoc} % (neuer Wert nach dem Anstecken) → Zwangsladung (now) bis ${this.c.winterSoc} %`);
            Object.assign(this.z, { winter: true, voll: false });
            const zl = this.winterZiel(); if (zl !== this.c.winterSoc) this.log(`evcc kennt noch ${this.sauber(this.val(D.evccSoc))} % – Ladeziel für evcc ${zl} %, Ende bei ${this.c.winterSoc} %`);
            this.limit(zl, 'Winterladung Start (Standverlust)'); this.modus('now', 'Winter-Zwangsladung (Standverlust)');
            this.telegram(`🔋 Tavascan: Ladestand ist doch nur ${soc} % – lade auf die Winter-Reserve von ${this.c.winterSoc} %`);
            return;
        }
        if (this.z.verbunden && !this.z.voll && !this.z.anlade && !this.z.winter) {
            const l = parseInt(this.val(D.limit), 10), lim = l > 20 ? l : this.c.standardLimit;
            if (soc >= lim && soc > 0) { this.z.voll = true; this.log(`Ladelimit ${lim} % erreicht (${soc} %)`); this.telegram(`🔋 Tavascan geladen! Das eingestellte Ladelimit von ${lim}% wurde erreicht (Aktuell: ${soc}%).`); }
        }
    }

    // ---------- Anstecken / Abstecken ----------
    verbunden(status) {
        const D = this.dp;
        if (status && !this.z.verbunden) this.z.verbundenSeit = Date.now();
        this.log(`angesteckt: ${status ? 'ja' : 'nein'}`);
        // evcc meldet bei Störungen/Neustarts kurz „nicht angesteckt“ – erst nach 1 Min ohne Gegenmeldung als Abstecken werten
        if (status && this.trennPruef) {
            clearTimeout(this.trennPruef); this.trennPruef = null; clearTimeout(this.standbyTimer); this.standbyBis = 0; this.zielModus = 'now';
            const v = this.vorher; this.vorher = null;
            this.log('nur kurzer Aussetzer von evcc – Auto gilt weiter als angesteckt' + (v ? `, vorherige Einstellung zurück (${v.mode} / ${v.limit} %)` : ''));
            if (v) { if (v.limit > 0) this.limit(v.limit, 'Aussetzer – zurück'); if (v.mode) this.modus(v.mode, 'Aussetzer – zurück'); }
            return;
        }
        if (!status && this.z.verbunden && !this.trennPruef && !this.trennTimer) {
            // sofort Standby now / 100 % (wie im alten Script sofort umgeschaltet wurde) – evcc stellt beim Abstecken sonst seine Standardwerte (z. B. PV / 20 %) ein
            this.vorher = this.letzte ? Object.assign({}, this.letzte) : { mode: this.s(D.mode), limit: parseInt(this.val(D.limit), 10) };
            this.log('Kabel getrennt – sofort off / 100 % (Relais fallen ab), nach der Verzögerung Standby now / 100 %');
            this.zielModus = 'off';
            this.standby('beim Ausstecken', 1, true);
            this.trennPruef = this.nachher(() => { this.trennPruef = null; this.vorher = null; if (!this.an(this.val(D.connected))) this.abgesteckt(); }, 60000 * this.c.takt);
            return;
        }
        if (!status) return;
        {
            let warTrennung = false;
            if (this.trennTimer) { clearTimeout(this.trennTimer); this.trennTimer = null; warTrennung = true; this.log('Trennungs-Timer abgebrochen – wieder eingesteckt'); }
            this.zielModus = 'now';
            this.nachher(() => this.uebernehmeEvcc('angesteckt'), 30000 * this.c.takt);
            this.nachher(() => this.uebernehmeEvcc('angesteckt'), 120000 * this.c.takt);
            clearTimeout(this.standbyTimer); this.standbyBis = 0;
            if (this.z.verbunden && !warTrennung) return;
            Object.assign(this.z, { verbunden: true, voll: false, gemerktesLimit: this.c.standardLimit, anlade: true }); this.merkeVerbunden(true);
            this.log(`Angesteckt – ${this.c.anlade} Min Wachrütteln (now / 100 %)`);
            this.limit(100, 'Wachrütteln Start'); this.modus('now', 'Wachrütteln Start');
            this.telegram('🔌 Tavascan wurde angesteckt (Sofort-Ladestart aktiv)');
            this.nachher(() => {
                if (!this.z.verbunden) return;
                const soc = this.autoSoc(), ziel = Math.max(this.c.standardLimit, soc, this.z.gemerktesLimit);
                this.log(`Wachrütteln vorbei – Ladestand ${soc} %`);
                if (soc < this.c.winterSoc && soc > 0 && this.winterzeit()) {
                    this.log(`Winter: unter ${this.c.winterSoc} % → Zwangsladung (now) bis ${this.c.winterSoc} %`);
                    Object.assign(this.z, { winter: true, anlade: false });
                    this.limit(this.winterZiel(), 'Winterladung Start'); this.modus('now', 'Winter-Zwangsladung');
                } else if (this.z.hysterese || this.an(this.val(D.always))) {
                    this.log(`Wachrütteln beendet – Min+PV gewählt → minpv, Limit ${ziel} %`);
                    Object.assign(this.z, { anlade: false, hysterese: true });
                    this.modus('minpv', 'Wachrütteln Ende → Min+PV'); this.limit(ziel, 'Ladestart (Min+PV)');
                } else {
                    this.log(`${this.winterzeit() ? 'Ladestand ausreichend' : 'Sommer'} (${soc} %) → PV-Modus, Limit ${ziel} %`);
                    this.z.anlade = false;
                    this.limit(ziel, 'normaler Ladestart'); this.modus('pv', 'Überschuss-Start');
                }
            }, this.ms(this.c.anlade));
        }
    }
    /** Zusammenfassung der Ladesession (Werte aus evcc/Tibber-Datenpunkten) */
    zusammenfassung(nachNeustart) {
        const D = this.dp, f = id => { const v = parseFloat(this.val(id)); return isNaN(v) ? '0.00' : v.toFixed(2); };
        const kwh = f(D.kwh), preis = f(D.preis), dauer = this.val(D.dauer) != null ? String(this.val(D.dauer)) : '0 Minuten', endSoc = this.autoSoc();
        return `🚗 Tavascan wurde ausgesteckt${nachNeustart ? ' (während eines Adapter-Neustarts)' : ''}\n\n📊 Zusammenfassung Ladesession:\n🔋 End-Ladestand: ${endSoc}%\n⚡ Geladen: ${kwh} kWh\n⏱️ Ladedauer: ${dauer}\n💶 Kosten: ${preis} €`;
    }
    /** angesteckt ja/nein merken – überlebt einen Neustart des Adapters (z. B. beim Update), damit kein Abstecken verloren geht */
    /** Hinweis fürs Dashboard, warum der Modus gerade so steht (z. B. Vampir-Schutz) – leer = nichts Besonderes */
    hinweis(text) { if (this.probe) return; if (this._hinweis === text) return; this._hinweis = text; this.a.setStateAsync('tavascan.hinweis', text || '', true).catch(() => {}); }
    merkeVerbunden(v) { this.a.setStateAsync('tavascan.angesteckt', !!v, true).catch(() => {}); }
    abgesteckt() {
        const D = this.dp;
        {
            this.log(`Abstecken seit 1 Min bestätigt – Meldung per Telegram, off bleibt, in ${this.c.verz} Min Standby now / 100 % fürs nächste Anstecken`);
            // Meldung sofort (nicht erst nach der Standby-Verzögerung) – ein Neustart in der Wartezeit hätte sie sonst verschluckt
            this.telegram(this.zusammenfassung()); this.merkeVerbunden(false);
            if (!this.trennTimer) this.trennTimer = this.nachher(() => {
                this.trennTimer = null;
                Object.assign(this.z, { verbunden: false, winter: false, anlade: false, hysterese: false, gesperrt: false, voll: false });
                this.zielModus = 'now';
                this.standby('Vorbereitung fürs nächste Anstecken');
            }, this.ms(this.c.verz));
            this.z.verbunden = false; this.standby('nach dem Ausstecken');
        }
    }
    standby(grund, versuch = 1, trotzdem = false) {
        if (this.z.verbunden && !trotzdem && !this.trennPruef) return;
        clearTimeout(this.standbyTimer);
        if (versuch > 1 && !this.trennPruef && this.vonHand()) return this.log('Standby: Modus wurde von Hand gewählt – bleibt so');
        const ziel = this.zielModus || 'now';
        const modusOk = this.s(this.dp.mode) === ziel, limitOk = parseInt(this.val(this.dp.limit), 10) === 100;
        if (versuch === 1) { this.log(`Standby (${grund}): ${ziel} / 100 %`); this.standbyBis = Date.now() + this.ms(Math.max(10, this.c.verz + 5)); }
        if (!limitOk) this.senden(this.dp.limitSet, 100, `Standby (${grund}, Versuch ${versuch})`);
        if (!modusOk) this.senden(this.dp.modeSet, ziel, `Standby (${grund}, Versuch ${versuch})`);
        if (modusOk && limitOk) { if (versuch > 1) this.log(`Standby bestätigt: ${ziel} / 100 %`); return; }
        if (this.probe) return;   // im Probebetrieb nicht wiederholen
        if (versuch === 6) this.log(`evcc übernimmt „${this.zielModus || 'now'} / 100 %“ nicht (Modus ${this.val(this.dp.mode)}, Limit ${this.val(this.dp.limit)}) – versuche es alle 5 Min weiter, bitte evcc prüfen`, 'warn');
        this.standbyTimer = this.nachher(() => this.standby(grund, versuch + 1, trotzdem), (versuch >= 6 ? 300000 : 30000) * this.c.takt);
    }

    /** Nicht angesteckt: stellt evcc von sich aus andere Werte ein (z. B. Standardwerte PV / 20 % nach einem Neustart
     *  oder Stromausfall), wird nach 1 Min wieder Standby gesetzt. Eine Wahl von Hand bleibt stehen. */
    vonHand() { return Date.now() - (this.handWahl || 0) < 120000 * this.c.takt; }
    standbyWache(o) {
        if (!o.state.ack || this.z.verbunden || this.trennPruef || this.trennTimer || this.probe) return;
        if (this.vonHand()) return;
        clearTimeout(this.wacheTimer);
        this.wacheTimer = this.nachher(() => {
            this.wacheTimer = null;
            if (this.z.verbunden || this.trennPruef || this.trennTimer || this.vonHand()) return;
            const ziel = this.zielModus || 'now';
            if (this.s(this.dp.mode) === ziel && parseInt(this.val(this.dp.limit), 10) === 100) return;
            this.log(`evcc steht ohne Auto auf ${this.val(this.dp.mode)} / ${this.val(this.dp.limit)} % (z. B. nach Neustart/Stromausfall) – Standby wieder setzen`);
            this.standby('evcc hat eigene Werte gesetzt');
        }, 60000 * this.c.takt);
    }

    // ---------- Hausspeicher: Hysterese + Vampir-Schutz ----------
    speicher(bat, bestaetigt = false) {
        const D = this.dp, m = this.s(D.mode) || 'smart', always = this.an(this.val(D.always));
        const minLadung = m === 'minpv' || ((m === 'smart' || m === 'pv') && always);
        if (this.z.verbunden) {
            if ((m === 'smart' || m === 'pv') && bat <= this.c.vampAus) {
                // erst handeln, wenn der niedrige Wert 3 Min anhält (evcc-Störungen liefern kurz 0 %)
                if (!this.vampTimer) this.vampTimer = this.nachher(() => { this.vampTimer = null; const b = parseFloat(this.val(D.batSoc)); if (isFinite(b) && b <= this.c.vampAus) this.speicher(Math.round(b), true); }, 180000 * this.c.takt);
                if (!bestaetigt) return;
                this.log(`Vampir-Schutz: Hausspeicher ${bat} % ≤ ${this.c.vampAus} % (seit 3 Min) → evcc „off“`); this.hinweis(`Vampir-Schutz: Hausspeicher ${bat} % – zurück auf PV ab ${this.c.vampAn} %`); return this.modus('off', 'Vampir-Schutz'); }
            if (this.vampTimer && bat > this.c.vampAus) { clearTimeout(this.vampTimer); this.vampTimer = null; }
            if (m === 'off' && bat >= this.c.vampAn && !this.z.hysterese) { this.log(`Vampir-Schutz: Hausspeicher erholt (${bat} %) → zurück auf pv`); this.hinweis(''); return this.modus('pv', 'Vampir-Schutz beendet'); }
            if (m === 'off' && this._hinweis && /^Vampir/.test(this._hinweis)) this.hinweis(`Vampir-Schutz: Hausspeicher ${bat} % – zurück auf PV ab ${this.c.vampAn} %`);
        }
        if (this.z.anlade || this.z.winter || !this.z.verbunden) return;
        const aus = this.winterzeit() ? this.c.ausW : this.c.ausS, an = this.winterzeit() ? this.c.anW : this.c.anS;
        if (bat <= aus && minLadung) { this.log(`Hysterese: Speicher ${bat} % ≤ ${aus} % → pv (nur Überschuss)`); this.z.hysterese = true; this.modus('pv', 'Hysterese aktiv'); }
        else if (bat >= an && this.z.hysterese && (m === 'smart' || m === 'pv') && !this.z.gesperrt) {
            this.log(`Hysterese: Speicher erholt (${bat} % ≥ ${an} %) → zurück auf minpv`);
            Object.assign(this.z, { hysterese: false, gesperrt: true }); this.modus('minpv', 'Hysterese beendet');
            this.nachher(() => { this.z.gesperrt = false; }, 60000 * this.c.takt);
        }
    }

    async start() {
        const D = this.dp;
        for (const id of [D.connected, D.charging, D.mode, D.limit, D.always, D.evccSoc, D.batSoc, D.vwSoc, D.soc, D.kwh, D.preis, D.dauer]) if (id) await this.abo(id);
        if (!this.probe) {   // Typ von mode.set auf Text korrigieren (wie im Script)
            const o = await this.a.getForeignObjectAsync(D.modeSet).catch(() => null);
            if (o && o.common && o.common.type !== 'string') { o.common.type = 'string'; await this.a.setForeignObjectAsync(D.modeSet, o); this.log(`${D.modeSet} auf Typ „string“ korrigiert`); }
        }
        const ne = (id, fn) => this.on(id, o => { if (o.state.val == null || (o.oldState && o.oldState.val === o.state.val)) return; fn(o); });
        ne(D.always, o => {
            if (this.z.anlade || this.z.winter) return;
            const a = this.an(o.state.val), m = this.s(D.mode) || 'smart';
            if (a && (m === 'smart' || m === 'minpv')) { this.z.hysterese = true; this.log('Dashboard: „Min+PV“ gewählt → Speicher-Hysterese aktiv'); }
            else if (!a && this.z.hysterese) { this.z.hysterese = false; this.log('Dashboard: „PV“ gewählt → Hysterese beendet'); }
        });
        const merken = () => { if (this.z.verbunden && !this.trennPruef && !this.trennTimer) this.letzte = { mode: this.s(D.mode), limit: parseInt(this.val(D.limit), 10) }; };
        ne(D.mode, o => {
            const m = this.s(D.mode); merken(); if (m !== 'off' && this._hinweis) this.hinweis('');   // Modus von Hand bzw. zurück geändert → Hinweis weg
            if (!this.z.anlade && !this.z.winter && (m === 'off' || m === 'now') && this.z.hysterese) { this.z.hysterese = false; this.log(`Modus auf „${m}“ geändert – Hysterese abgebrochen`); }
            if (o.state.ack && (this.trennPruef || !this.z.verbunden) && Date.now() < this.standbyBis && !this.vonHand()) { clearTimeout(this.standbyTimer); this.standbyTimer = this.nachher(() => this.standby('evcc hat zurückgestellt', 2, true), 3000 * this.c.takt); }
            else this.standbyWache(o);
        });
        ne(D.limit, o => { merken(); if (o.state.ack && (this.trennPruef || !this.z.verbunden) && Date.now() < this.standbyBis && !this.vonHand()) { clearTimeout(this.standbyTimer); this.standbyTimer = this.nachher(() => this.standby('evcc hat zurückgestellt', 2, true), 3000 * this.c.takt); } else this.standbyWache(o); });
        // Wahl von Hand (Dashboard, evcc-Oberfläche über ioBroker) merken – die wird im Standby nicht zurückgestellt
        for (const id of [D.modeSet, D.limitSet, this.live + '.mode_set', this.live + '.limitSoc_set']) if (id) { await this.abo(id); this.on(id, o => { if (!o.state.ack) this.handWahl = Date.now(); }); }
        if (D.vwSoc) ne(D.vwSoc, o => {
            if (this.z.verbunden && this.laedt()) return;   // beim Laden ist evcc die Live-Quelle
            const w = this.sauber(o.state.val), e = this.getState(D.evccSoc), a = this.getState(D.soc);
            if (e && a && e.lc && o.state.lc && e.lc > o.state.lc && this.sauber(a.val) === this.sauber(e.val)) return this.log(`VW-Cloud meldet ${w} %, evcc-Wert ${this.sauber(e.val)} % ist aktueller – bleibt`);
            this.socSetzen(w, this.z.verbunden ? 'angesteckt, lädt nicht (VW-Cloud)' : 'unterwegs (VW-Cloud)');
        });
        ne(D.evccSoc, () => this.uebernehmeEvcc(this.z.verbunden ? 'Laden' : 'neue Meldung'));
        ne(D.soc, o => this.socGeaendert(this.sauber(o.state.val)));   // falls ein anderes Script den Ladestand schreibt
        ne(D.connected, o => this.verbunden(this.an(o.state.val)));
        if (D.charging) ne(D.charging, o => { this.z.geladenBis = this.an(o.state.val) ? Infinity : Date.now(); });
        ne(D.batSoc, o => { const b = parseFloat(o.state.val); if (!isFinite(b) || b < 0 || b > 100) return this.log(`Hausspeicher-Wert ungültig („${o.state.val}“) – ignoriert`); this.speicher(Math.round(b)); });

        this.z.verbunden = this.an(this.val(D.connected));
        // Abstecken während eines Neustarts (z. B. Update) nachholen: vorher angesteckt gemerkt, evcc meldet jetzt sicher „nicht angesteckt“
        await this.a.setObjectNotExistsAsync('tavascan.angesteckt', { type: 'state', common: { name: 'Tavascan angesteckt (gemerkt über Neustarts)', type: 'boolean', role: 'indicator', read: true, write: false }, native: {} }).catch(() => {});
        const gemerkt = await this.a.getStateAsync('tavascan.angesteckt').catch(() => null);
        await this.a.setObjectNotExistsAsync('tavascan.hinweis', { type: 'state', common: { name: 'Tavascan: Grund für den aktuellen Modus (fürs Dashboard)', type: 'string', role: 'text', read: true, write: false, def: '' }, native: {} }).catch(() => {});
        { const h0 = await this.a.getStateAsync('tavascan.hinweis').catch(() => null); this._hinweis = h0 && h0.val ? String(h0.val) : ''; if (this._hinweis && this.s(D.mode) !== 'off') this.hinweis(''); }
        if (gemerkt && gemerkt.val === true && !this.z.verbunden) this.nachher(() => {
            const c = this.getState(D.connected);
            if (!c || c.val == null || this.an(c.val) || this.z.verbunden) return;
            this.log('Tavascan wurde während eines Neustarts ausgesteckt – Meldung wird nachgeholt');
            this.telegram(this.zusammenfassung(true)); this.merkeVerbunden(false);
        }, 30000 * this.c.takt);
        else this.merkeVerbunden(this.z.verbunden);
        if (this.z.verbunden) this.nachher(() => { this.uebernehmeEvcc('Start'); const soc = this.autoSoc();
            this.log(`Start-Prüfung: Ladestand ${soc} % (evcc ${this.sauber(this.val(D.evccSoc))} %, VW-Cloud ${this.sauber(this.val(D.vwSoc))} %), Modus „${this.s(D.mode)}“, Limit ${this.val(D.limit)} %, lädt ${this.laedt() ? 'ja' : 'nein'}, Winter-Reserve ${this.c.winterSoc} %`);
            this.socGeaendert(soc); }, 5000 * this.c.takt);
        else this.nachher(() => this.standby('Start, Auto nicht angesteckt'), 10000 * this.c.takt);
        if (this.probe) this.alle(() => this.vergleichen([['Ladestand', D.soc, this.live + '.SoC']], `${this.a.namespace}.probe.Tavascan_Vergleich`), 30000);
        const w = this.winterzeit();
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (sendet nichts an evcc/Telegram)' : ''} · ${this.z.verbunden ? 'angesteckt' : 'nicht angesteckt'} · Ladestand ${this.autoSoc()} % · ${w ? 'Winter' : 'Sommer'}: Hysterese aus ≤ ${w ? this.c.ausW : this.c.ausS} %, an ≥ ${w ? this.c.anW : this.c.anS} %`);
        return true;
    }
}

/** Einstellungen aus dem Script „Tavascan_Ladesteuerung“ */
function tavascanAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const z = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(\\d+)`).exec(src); return m ? Number(m[1]) : undefined; };
    const n = {}, set = (k, v) => { if (v !== undefined) n[k] = v; };
    set('tavMqtt', s('MQTT_INSTANCE')); set('tavBatSoc', s('DP_E3DC_BAT_SOC')); set('tavVwSoc', s('DP_VW_ADAPTER_SOC'));
    const a = s('DP_ANZEIGE_SOC'); if (a) n.tavPrefix = a.replace(/\.SoC$/, '');
    const lp = /loadpoints\.(\d+)\.connected/.exec(src); if (lp) n.tavLadepunkt = Number(lp[1]);
    set('tavVerzMin', z('VERZOEGERUNG_MINUTEN')); set('tavAnladeMin', z('ANLADE_ZEIT_MINUTEN'));
    const h = /SCHWELLE_AUS\s*=\s*istWinterzeit\(\)\s*\?\s*(\d+)\s*:\s*(\d+)/.exec(src), h2 = /SCHWELLE_AN\s*=\s*istWinterzeit\(\)\s*\?\s*(\d+)\s*:\s*(\d+)/.exec(src);
    if (h) { n.tavAusWinter = +h[1]; n.tavAusSommer = +h[2]; } if (h2) { n.tavAnWinter = +h2[1]; n.tavAnSommer = +h2[2]; }
    const v1 = /batSoc\s*<=\s*(\d+)\)\s*\{\s*\n?\s*log\(`\[Vampir/.exec(src), v2 = /batSoc\s*>=\s*(\d+)\s*&&\s*!hysterese/.exec(src);
    if (v1) n.tavVampirAus = +v1[1]; if (v2) n.tavVampirAn = +v2[1];
    const wm = /istWinterzeit\(\)\s*\{[\s\S]*?return\s*\(([^;]*)\);/.exec(src);
    if (wm) { const mon = (wm[1].match(/===\s*(\d+)/g) || []).map(x => Number(x.replace(/\D/g, '')) + 1); if (mon.length) n.tavWinterMonate = mon.join(', '); }
    if (/sendTo\("telegram\.0"/.test(src)) n.tavTelegram = 'telegram.0';
    return n;
}
module.exports = { Tavascan, tavascanAusScript };
