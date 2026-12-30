'use strict';
/*
 * Wohnmobil-Wächter (Diebstahlwarnung über den GPS-Tracker, z. B. traccar)
 *  - steht das Wohnmobil (Zündung aus, keine Bewegung), wird es scharf und merkt sich den Abstellort
 *  - Regel 1: Steht das Wohnmobil zu Hause und keine der eingetragenen Personen ist daheim, kann es keiner von ihnen fahren → sofort ALARM.
 *  - Regel 2: Sind alle eingetragenen Personen zu Hause, darf sich das Wohnmobil nicht bewegen – sonst gilt es als gestohlen.
 *    Bewegung = schneller als 10 km/h oder weiter als <Radius> m vom Abstellort (auch Abschleppen).
 *    Weil die Anwesenheit „weg“ verzögert meldet, wird nach der ersten Bewegung <Prüfzeit> Min gewartet:
 *    sind dann noch alle zu Hause → ALARM (Telegram mit Karte), ist jemand unterwegs → eigene Fahrt, nichts passiert.
 *  - solange Alarm: alle paar Minuten der aktuelle Standort, bis es wieder steht
 *  - einzige Ausnahme: „Werkstatt“ (Dashboard oder Knopf in der Alarm-Nachricht) – kein Alarm, bis wieder ausgeschaltet
 *  - Tracker meldet sich ungewöhnlich lange nicht → einmalige Warnung
 * Datenpunkte unter <womoPrefix>.Waechter (Standard 0_userdata.0.Wohnmobil.Waechter)
 */
const { Basis, zahl } = require('./basis');

const meter = (a, b, c, d) => { const R = 6371e3, r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const wahr = v => v === true || v === 'true' || v === 1 || v === '1';

class WomoWaechter extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Wohnmobil-Wächter');
        this.cfg = cfg;
        this.W = String(cfg.womoPrefix || '0_userdata.0.Wohnmobil').replace(/\.$/, '') + '.Waechter';
        this.T = String(cfg.womoTracker || '').replace(/\.$/, '');
        this.tg = cfg.womoTelegram || cfg.fhTelegram || cfg.egTelegram || 'telegram.0';
        this.personen = String(cfg.womoPersonen || '').split(/[,;\s]+/).filter(Boolean);
        this.radius = zahl(cfg.womoRadius, 300); this.tempo = zahl(cfg.womoTempo, 10);
        this.stilleH = zahl(cfg.womoStilleH, 24); this.wiederMin = zahl(cfg.womoWiederMin, 3); this.pruefMin = zahl(cfg.womoPruefMin, 20); this.werkTage = zahl(cfg.womoWerkstattTage, 3); this.werkErinnert = 0;
        this.takt = Number(cfg._womoTakt) || 1;
        this.stehtSeit = 0; this.letzteMeldung = 0; this.letzterOrt = null; this.stilleGemeldet = false;
    }
    w(k) { return this.W + '.' + k; }
    t(k) { return this.T + '.' + k; }
    num(id) { const v = parseFloat(String(this.val(id) ?? '').replace(',', '.')); return isFinite(v) ? v : null; }
    karte(lat, lon) { return lat == null ? '' : `https://maps.google.com/?q=${lat.toFixed(5)},${lon.toFixed(5)}`; }
    senden(text, knoepfe) {
        if (!this.tg) return;
        const msg = { text };
        if (knoepfe) msg.reply_markup = { inline_keyboard: [knoepfe.map(([t, d]) => ({ text: t, callback_data: d }))] };
        this.a.sendTo(this.tg, 'send', msg);
    }
    keinerZuHause() { const da = this.personen.filter(id => this.val(id) != null); return da.length > 0 && da.every(id => !wahr(this.val(id))); }
    zuHauseAbgestellt(ort) { return !!(ort && this.heim && meter(ort.lat, ort.lon, this.heim[0], this.heim[1]) <= Math.max(this.radius, 300)); }
    allesZuHause() { const da = this.personen.filter(id => this.val(id) != null); return da.length > 0 && da.every(id => wahr(this.val(id))); }
    namen() { return this.personen.map(id => id.split('.').pop()).join(' und '); }

    async trackerSuchen() {
        if (this.T) return true;
        const o = await this.a.getForeignObjectsAsync('traccar.*.devices.*.latitude', 'state').catch(() => ({})) || {};
        const id = Object.keys(o).sort()[0];
        if (!id) return false;
        this.T = id.replace(/\.latitude$/, ''); return true;
    }

    async start() {
        // Heimadresse aus den ioBroker-Systemeinstellungen (für „zu Hause abgestellt“)
        const sys = await this.a.getForeignObjectAsync('system.config').catch(() => null);
        const hl = sys && sys.common ? parseFloat(sys.common.latitude) : NaN, ho = sys && sys.common ? parseFloat(sys.common.longitude) : NaN;
        this.heim = isFinite(hl) && isFinite(ho) ? [hl, ho] : null;
        if (!await this.trackerSuchen()) { this.log('kein Tracker gefunden (traccar) – Wächter nicht gestartet', 'warn'); return false; }
        const anlegen = async (k, v, common) => { await this.abo(this.w(k)); if (this.val(this.w(k)) == null) await this.setze(this.w(k), v, common); };
        await anlegen('Scharf', false, { type: 'boolean', role: 'indicator', name: 'Wächter scharf (Wohnmobil abgestellt)' });
        await anlegen('Alarm', false, { type: 'boolean', role: 'indicator.alarm', name: 'Alarm: Wohnmobil bewegt sich' });
        await anlegen('Status', '', { type: 'string', role: 'text', name: 'Zustand des Wächters' });
        await anlegen('Abstellort', '', { type: 'string', role: 'json', name: 'Abstellort {lat, lon, seit}' });
        await anlegen('Werkstatt', false, { type: 'boolean', role: 'switch', name: 'In der Werkstatt – kein Alarm', write: true });
        for (const k of ['latitude', 'longitude', 'ignition', 'motion', 'speed', 'last_update', 'status']) await this.abo(this.t(k));
        for (const p of this.personen) await this.abo(p);
        if (this.tg) await this.abo(this.tg + '.communicate.request');
        ['latitude', 'longitude', 'ignition', 'motion', 'speed'].forEach(k => this.on(this.t(k), () => this.pruefen()));
        this.on(this.w('Werkstatt'), () => this.pruefen());
        if (this.tg) this.on(this.tg + '.communicate.request', e => this.antwort(e.state && e.state.val));
        this.alle(() => { this.pruefen(); this.stillePruefen(); }, 60000 * this.takt);
        this.nachher(() => this.pruefen(), 2000 * this.takt);
        if (!this.personen.length) this.log('keine Personen eingetragen – ohne sie gibt es keinen Alarm (Reiter „Wohnmobil“)', 'warn');
        this.log(`gestartet: Tracker ${this.T}; Alarm, wenn sich das Wohnmobil bewegt und nach ${this.pruefMin} Min ${this.namen() || '…'} noch zu Hause sind; Warnung nach ${this.stilleH} h ohne Meldung`);
        return true;
    }

    /** Antwort auf den Knopf in Telegram: Text kommt als „[Name]womo_werkstatt“ */
    async antwort(v) {
        const m = /^\[([^\]]*)\](womo_[a-z]+)$/.exec(String(v || '').trim()); if (!m) return;
        if (m[2] === 'womo_zurueck') {   // Erinnerung beantwortet: Werkstatt beenden
            await this.setze(this.w('Werkstatt'), false); this.werkErinnert = 0;
            this.senden(`🛡️ Werkstatt beendet (von ${m[1] || 'jemand'}) – der Wächter ist wieder aktiv.`); return this.pruefen();
        }
        if (m[2] !== 'womo_werkstatt') return;
        await this.setze(this.w('Werkstatt'), true); await this.alarmAus();
        this.senden(`🔧 Wohnmobil in der Werkstatt (gemeldet von ${m[1] || 'jemand'}) – kein Alarm, bis „Werkstatt“ im Dashboard wieder ausgeschaltet wird.`);
    }
    async alarmAus() { await this.setze(this.w('Alarm'), false); }

    /** nacheinander prüfen – mehrere Tracker-Werte kommen fast gleichzeitig */
    async pruefen() {
        if (this.gestoppt) return;
        if (this.laeuft) { this.nochmal = true; return; }
        this.laeuft = true;
        try { do { this.nochmal = false; await this.pruefenJetzt(); } while (this.nochmal && !this.gestoppt); }
        catch (e) { this.log(e.message, 'warn'); }
        finally { this.laeuft = false; }
    }
    async pruefenJetzt() {
        const lat = this.num(this.t('latitude')), lon = this.num(this.t('longitude'));
        const ign = wahr(this.val(this.t('ignition'))), mot = wahr(this.val(this.t('motion'))), spd = this.num(this.t('speed')) || 0;
        const werkstatt = wahr(this.val(this.w('Werkstatt')));
        // Zündung zählt nicht: viele Tracker erkennen sie an der Bordspannung – Landstrom oder Solar-Ladegerät heben die an
        const steht = !mot && spd < 3, jetzt = Date.now();
        let ort = null; try { ort = JSON.parse(this.val(this.w('Abstellort')) || 'null'); } catch (e) { ort = null; }
        // Werkstatt gerade beendet: alten Abstellort vergessen – scharf erst, wenn es wieder abgestellt ist
        if (this.warWerkstatt && !werkstatt && ort) { ort = null; await this.setze(this.w('Abstellort'), ''); }
        this.warWerkstatt = werkstatt;
        const weg = ort && lat != null ? meter(lat, lon, ort.lat, ort.lon) : 0;

        // „steht“ erst, wenn sich auch die Position nicht mehr ändert (Abschleppen: Zündung aus, aber der Ort wandert)
        const gewandert = lat != null && this.ruhePos && meter(lat, lon, this.ruhePos[0], this.ruhePos[1]) > 50;
        if (lat != null && (!this.ruhePos || gewandert)) { this.ruhePos = [lat, lon]; this.ruheSeit = jetzt; }
        // Position seit 10 Min unverändert und der Tracker meldet sich (frische Werte) – auch wenn Zündung/Bewegung hängen bleiben
        const lu = this.num(this.t('last_update')), frisch = lu && jetzt - lu < 15 * 60000 * this.takt;
        const ortRuhig = () => !gewandert && frisch && this.ruheSeit && jetzt - Math.max(this.ruheSeit, this.alarmSeit || 0) >= 10 * 60000 * this.takt;
        if (steht && !gewandert) { if (!this.stehtSeit) this.stehtSeit = jetzt; } else this.stehtSeit = steht ? jetzt : 0;
        const abgestellt = steht && jetzt - this.stehtSeit >= 3 * 60000 * this.takt;
        const wiederRuhig = steht && jetzt - this.stehtSeit >= 10 * 60000 * this.takt;

        if (abgestellt && lat != null && (!ort || werkstatt || this.eigeneFahrt)) {
            ort = { lat, lon, seit: jetzt }; this.eigeneFahrt = false;
            await this.setze(this.w('Abstellort'), JSON.stringify(ort));
        }
        const scharf = !werkstatt && !!ort && !this.eigeneFahrt && this.personen.length > 0;
        await this.setze(this.w('Scharf'), scharf);
        let alarm = wahr(this.val(this.w('Alarm')));
        if (alarm && werkstatt) { await this.alarmAus(); alarm = false; this.verdacht = 0; }

        const bewegt = spd > this.tempo || weg > this.radius;
        if (!alarm && scharf && bewegt) {
            // erste Bewegung: abwarten – fahrt ihr selbst, meldet euch die Anwesenheit inzwischen als „unterwegs“
            if (!this.verdacht) {
                this.verdacht = jetzt;
                // zu Hause abgestellt und keiner von euch daheim → kann keiner von euch sein → sofort Alarm
                this.sofort = this.zuHauseAbgestellt(ort) && this.keinerZuHause();
                this.log(this.sofort ? 'bewegt sich – steht zu Hause und niemand ist daheim → sofort Alarm' : `bewegt sich – prüfe in ${this.pruefMin} Min die Anwesenheit`);
            }
            if (this.sofort) {
                await this.setze(this.w('Alarm'), true); alarm = true; this.alarmSeit = jetzt; this.verdacht = 0; this.sofort = false;
                this.letzteMeldung = jetzt; this.letzterOrt = lat != null ? [lat, lon] : null;
                this.senden(`🚨 ALARM: Das Wohnmobil bewegt sich zu Hause weg, obwohl ${this.namen()} nicht daheim sind!\n${this.karte(lat, lon)}`, [['🔧 Ist in der Werkstatt', 'womo_werkstatt']]);
                this.log('ALARM: Wohnmobil bewegt sich, niemand zu Hause', 'warn');
            } else if (!this.allesZuHause()) { this.verdacht = 0; this.eigeneFahrt = true; this.log('jemand ist unterwegs → eigene Fahrt, kein Alarm'); }
            else if (jetzt - this.verdacht >= this.pruefMin * 60000 * this.takt && (weg > this.radius || !steht)) {
                await this.setze(this.w('Alarm'), true); alarm = true; this.alarmSeit = jetzt; this.verdacht = 0;
                this.letzteMeldung = jetzt; this.letzterOrt = lat != null ? [lat, lon] : null;
                this.senden(`🚨 ALARM: Das Wohnmobil bewegt sich, obwohl ${this.namen()} zu Hause sind!` + (weg ? ` (${weg < 1000 ? Math.round(weg) + ' m' : (weg / 1000).toFixed(1).replace('.', ',') + ' km'} vom Abstellort)` : '') + `\n${this.karte(lat, lon)}`,
                    [['🔧 Ist in der Werkstatt', 'womo_werkstatt']]);
                this.log('ALARM: Wohnmobil bewegt sich, alle zu Hause', 'warn');
            }
        } else if (!alarm && this.verdacht && steht && weg <= this.radius) {
            this.verdacht = 0;   // nur kurz bewegt (z. B. umgeparkt) und wieder ruhig
        }
        if (alarm && !this.letzterOrt && lat != null) {
            // nach einem Neustart mit noch aktivem Alarm: Position merken, nicht sofort „unterwegs“ melden
            this.letzterOrt = [lat, lon]; this.letzteMeldung = jetzt; this.alarmSeit = jetzt;
            this.log('Alarm ist noch aktiv (vor dem Neustart ausgelöst) – melde erst wieder, wenn sich das Wohnmobil bewegt', 'warn');
        }
        if (alarm) {
            if (wiederRuhig || ortRuhig()) {
                await this.alarmAus();
                this.senden(`🅿️ Das Wohnmobil steht jetzt wieder – hier:\n${this.karte(lat, lon)}`);
                await this.setze(this.w('Abstellort'), JSON.stringify({ lat, lon, seit: jetzt }));
            } else if (jetzt - this.letzteMeldung >= this.wiederMin * 60000 * this.takt && lat != null) {
                const neu = !this.letzterOrt || meter(lat, lon, this.letzterOrt[0], this.letzterOrt[1]) > 30;
                if (neu) this.senden(`🚐 Wohnmobil unterwegs${spd > 3 ? ' · ' + Math.round(spd) + ' km/h' : ''}:\n${this.karte(lat, lon)}`);
                this.letzteMeldung = jetzt; this.letzterOrt = [lat, lon];
            }
        }
        // Erinnerung: „Werkstatt“ seit Tagen an, das Wohnmobil steht aber wieder zu Hause
        if (werkstatt && abgestellt && lat != null && this.zuHauseAbgestellt({ lat, lon })) {
            const seit = (this.getState(this.w('Werkstatt')) || {}).lc || jetzt;
            if (jetzt - seit >= this.werkTage * 86400000 * this.takt && jetzt - this.werkErinnert >= 86400000 * this.takt) {
                this.werkErinnert = jetzt;
                this.senden(`🔧 Das Wohnmobil steht wieder zu Hause, „Werkstatt“ ist aber seit ${Math.round((jetzt - seit) / 86400000 / this.takt)} Tagen an – der Diebstahl-Wächter ist so lange aus.`, [['🛡️ Werkstatt beenden', 'womo_zurueck']]);
            }
        } else if (!werkstatt) this.werkErinnert = 0;
        const st = werkstatt ? 'in der Werkstatt – kein Alarm' : wahr(this.val(this.w('Alarm'))) ? 'ALARM – Wohnmobil bewegt sich' : this.verdacht ? 'bewegt sich – prüfe Anwesenheit'
            : this.eigeneFahrt ? 'unterwegs (jemand fährt)' : !this.personen.length ? 'keine Personen eingetragen' : scharf ? 'scharf' : 'wartet auf Abstellen';
        await this.setze(this.w('Status'), st);
    }

    /** Tracker meldet sich nicht → einmal warnen, beim nächsten Lebenszeichen Entwarnung */
    stillePruefen() {
        const lu = this.num(this.t('last_update')); if (!lu) return;
        const h = (Date.now() - lu) / 3600000;
        if (h >= this.stilleH && !this.stilleGemeldet && !wahr(this.val(this.w('Werkstatt')))) {
            this.stilleGemeldet = true;
            this.senden(`📡 Der Wohnmobil-Tracker meldet sich seit ${Math.round(h)} Stunden nicht mehr. Letzte Position:\n${this.karte(this.num(this.t('latitude')), this.num(this.t('longitude')))}`);
            this.log(`Tracker seit ${Math.round(h)} h ohne Meldung`, 'warn');
        } else if (h < 2 && this.stilleGemeldet) {
            this.stilleGemeldet = false; this.senden('📡 Der Wohnmobil-Tracker meldet sich wieder.');
        }
    }
}
module.exports = { WomoWaechter };
