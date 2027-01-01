'use strict';
/**
 * Wandtablet (ersetzt die Scripts „FP400_Tablet_Zone“, „Wandtablet“ und „Manuell Tablet“)
 *  • Tablet-Zone: FP2 (HomeKit über homekit-controller, Hauptquelle) ODER FP400 (Sensor-Zone occupancy_3 ODER Positionen targets).
 *    FP2: Zone vor dem Tablet (occupancy-detected); ist der homekit-controller getrennt, zählt der FP2 nicht (hängender Wert).
 *    FP400 – Betreten: eine Erkennung reicht. Verlassen: bei vollständiger Positionsliste (≤ 2 Personen) entscheiden die Positionen
 *    allein (ca. 2 s), sonst wird zusätzlich auf die Sensor-Zone gewartet. Ergebnis: Tablet_Zone, Helligkeit (Lux), Quelle.
 *  • Wachhalten: jemand vor dem Tablet → Helligkeit nach Raumlicht, Bildschirm an, Bildschirmschoner aus,
 *    alle 10 s „Bewegung“ an Fully. 2 Min im Bildschirmschoner → Tiefschlaf.
 *  • Laden: Akku ≤ 20 % → Ladestecker (Shelly) an, ≥ 80 % → aus.
 *  • Anruf: klingelt das Telefon (Fritzbox-Anrufmonitor), wird der Bildschirm geweckt und bleibt an, solange es klingelt.
 *  • App-Knöpfe: Datenpunkt auf true → App starten, nach 58 s Bildschirm wecken, nach 118 s zurück zum Dashboard.
 */
const { Basis, zahl } = require('./basis');

const wahr = v => v === true || v === 1 || v === 'true' || v === '1';

function zieleLesen(w) {
    if (w === null || w === undefined || w === '') return [];
    if (typeof w === 'string') { try { w = JSON.parse(w); } catch (e) { return []; } }
    if (!Array.isArray(w)) w = typeof w === 'object' ? Object.values(w) : [];
    return w.map(z => Array.isArray(z) ? { x: z[0], y: z[1] } : z).filter(z => z && z.x !== undefined && z.y !== undefined)
        .map(z => ({ x: Number(z.x), y: Number(z.y) })).filter(z => !isNaN(z.x) && !isNaN(z.y));
}
/** „5:10; 30:30; 80:70; 120“ → [[5,10],[30,30],[80,70],[Infinity,120]] */
function stufenLesen(s) {
    const l = String(s || '').split(/[;,\n]/).map(x => x.trim()).filter(Boolean).map(x => { const [a, b] = x.split(/[:=]/).map(Number); return b === undefined || isNaN(b) ? [Infinity, a] : [a, b]; })
        .filter(x => !isNaN(x[0]) && !isNaN(x[1])).sort((a, b) => a[0] - b[0]);
    return l.length ? l : [[5, 10], [30, 30], [80, 70], [Infinity, 120]];
}

class Wandtablet extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Wandtablet');
        this.probe = cfg.wtProbe !== false;
        const t = zahl(cfg._wtTakt, 1), ns = adapter.namespace, P = `${ns}.probe.Wandtablet`;
        const fully = (cfg.wtFully || 'fullybrowser.0.Tablet_Panel').replace(/\.$/, '');
        const fp = (cfg.wtFp400Prefix || '0_userdata.0.FP400').replace(/\.$/, '');
        this.c = {
            fully, takt: t,
            zoneAn: cfg.wtZoneAn !== false, mqtt: cfg.wtMqtt || '', z2m: (cfg.wtZ2m || '').replace(/\.$/, ''),
            fp2: String(cfg.wtFp2Zone || '').trim(), fp2Lux: String(cfg.wtFp2Lux || '').trim(),
            fp2Conn: String(cfg.wtFp2Verbindung || '').trim() || (String(cfg.wtFp2Zone || '').match(/^[\w-]+\.\d+/) || [''])[0] + '.info.connection',
            fp2Neueste: cfg.wtFp2Neueste === true,
            luxVon: cfg.wtLuxVon || (String(cfg.wtFp2Lux || '').trim() ? 'FP2' : 'FP400'),
            zoneDp: this.probe ? P + '.Tablet_Zone' : fp + '.Tablet_Zone', luxDp: this.probe ? P + '.Helligkeit' : fp + '.Helligkeit', quelleDp: this.probe ? P + '.Quelle' : fp + '.Quelle',
            liveZone: fp + '.Tablet_Zone', liveLux: fp + '.Helligkeit',
            yMin: zahl(cfg.wtYMin, 0), yMax: zahl(cfg.wtYMax, 70), xLinks: zahl(cfg.wtXLinks, zahl(cfg.wtXMax, 70)), xRechts: zahl(cfg.wtXRechts, zahl(cfg.wtXMax, 70)), posAus: 2000 * t, posAlter: 5000, vollBis: zahl(cfg.wtVollBis, 2),
            wachAn: cfg.wtWachAn !== false, stufen: stufenLesen(cfg.wtHelligkeit), wachTakt: zahl(cfg.wtWachSek, 10) * 1000 * t, schlaf: zahl(cfg.wtSchlafMin, 2) * 60000 * t,
            ladeAn: cfg.wtLadeAn !== false, lader: cfg.wtLader || '', ladeAb: zahl(cfg.wtLadeAb, 20), ladeBis: zahl(cfg.wtLadeBis, 80),
            appsAn: cfg.wtAppsAn !== false, apps: (Array.isArray(cfg.wtApps) ? cfg.wtApps : []).filter(x => x && x.dp && x.app).map(x => ({ dp: String(x.dp).trim(), app: String(x.app).trim() })),
            appWeck: 58000 * t, appZurueck: 118000 * t,
            anrufAn: cfg.wtAnrufWecken !== false && cfg.fritzAktiv !== false, anrufId: (cfg.fritzProbe !== false ? `${ns}.probe.Fritz` : (cfg.fritzPrefix || '0_userdata.0.Fritz').replace(/\.$/, '')) + '.anruf.json',
        };
        this.z = { fp2: false, f4: false, sensor: false, pos: false, posTimer: null, voll: false, zaehlt: false, ziele: [], zeit: 0, wach: null, schlaf: null, anruf: null, anrufSeit: 0 };
    }
    cmd(name) { return this.c.fully + '.Commands.' + name; }
    tablet(name, val) {
        const id = this.cmd(name);
        if (!this.da.has(id)) return;
        if (this.probe) return this.log(`Probe: würde Tablet „${name}“ = ${val} schalten`);
        this.schalte(id, val);
    }

    // ---------- Tablet-Zone ----------
    async aktualisieren(grund) {
        const C = this.c, z = this.z, vorher = this.val(C.zoneDp) === true, sensor = z.sensor && z.zaehlt;
        // FP400 für sich (Betreten: eine Erkennung reicht; Verlassen: bei vollständiger Liste die Positionen allein)
        if (!z.f4) z.f4 = z.pos || sensor;
        else { z.f4 = z.voll ? z.pos : (z.pos || sensor); if (!z.f4 && z.sensor) z.zaehlt = false; }
        const belegt = z.fp2 || z.f4;
        const quelle = belegt ? ([z.fp2 ? 'FP2' : null, z.f4 && z.pos ? 'Positionen' : null, z.f4 && sensor ? 'Sensor-Zone' : null].filter(Boolean).join(' + ') || 'Sensor-Zone') : '';
        await this.setze(C.quelleDp, quelle, { type: 'string', role: 'text', name: 'Tablet: erkannt durch' });
        if (vorher !== belegt || this.val(C.zoneDp) == null) {
            await this.setze(C.zoneDp, belegt, { type: 'boolean', role: 'sensor.occupancy', name: 'FP400: Person vor dem Tablet' });
            if (vorher !== belegt) { this.log(`${belegt ? 'Person vor dem Tablet' : 'Tablet-Bereich verlassen'} (${grund})`, 'debug'); this.zone(belegt); }
        }
    }
    sensor(v) { const n = wahr(v); if (n === this.z.sensor) return; this.z.sensor = n; if (n) this.z.zaehlt = true; this.aktualisieren('Sensor-Zone ' + n); }
    ziele(v, ts) { this.z.ziele = zieleLesen(v); this.z.zeit = ts || Date.now(); this.positionen(); }
    posSetzen(drin) {
        const z = this.z;
        if (drin) { if (z.posTimer) { clearTimeout(z.posTimer); z.posTimer = null; } if (!z.pos) { z.pos = true; this.aktualisieren('Positionen im Bereich'); } }
        else if (z.pos && !z.posTimer) z.posTimer = this.nachher(() => { z.posTimer = null; z.pos = false; this.aktualisieren('Positionen: Bereich verlassen'); }, this.c.posAus);
    }
    positionen() {
        const z = this.z, C = this.c;
        if (!z.zeit || Date.now() - z.zeit > C.posAlter) { z.voll = false; return this.posSetzen(false); }
        z.voll = z.ziele.length <= C.vollBis;
        // Kasten vor dem Tablet: y = Abstand nach vorn, x = seitlich (negativ = links vom Sensor, positiv = rechts)
        this.posSetzen(z.ziele.some(p => p.y > Math.max(0, C.yMin) && p.y <= C.yMax && p.x >= -C.xLinks && p.x <= C.xRechts));
    }
    /** FP2 legt eine in der Aqara-App gespeicherte Zone in HomeKit neu an (neue Nummer, alte bleibt stehen).
     *  Die Zonen tragen eine fortlaufende Nummer (Aqara-Merkmal C8622A33…): 0 = ganzer Raum, die höchste = zuletzt gespeicherte Zone.
     *  Mit „immer die neueste Zone“ wechselt der Adapter selbst auf diesen Sensor. */
    async fp2Neueste(start) {
        const C = this.c, basis = C.fp2.replace(/\.sensor-occupancy-\d+\.occupancy-detected$/, '');
        if (basis === C.fp2) return;
        const st = await this.a.getForeignStatesAsync(basis + '.sensor-occupancy-*').catch(() => ({})) || {};
        let best = null, bestNr = 0;
        for (const [id, s] of Object.entries(st)) {
            if (!/\.C8622A33-826A-4DD3-9BE9-D496361F29BB$/i.test(id) || !s) continue;
            const nr = Number(s.val), occ = id.replace(/\.[^.]+$/, '') + '.occupancy-detected';
            if (isFinite(nr) && nr > bestNr && occ in st) { bestNr = nr; best = occ; }
        }
        if (!best || best === C.fp2) return;
        const alt = C.fp2; C.fp2 = best;
        await this.abo(best); this.on(best, () => this.fp2Pruefen());
        this.log(`FP2: ${start ? 'neueste' : 'neue'} Zone (Nr. ${bestNr}) → nutze ${best.split('.').slice(-2, -1)[0]} statt ${alt.split('.').slice(-2, -1)[0]}`);
        this.fp2Pruefen('FP2-Zone gewechselt');
    }
    fp2Pruefen(grund) {
        const c = this.val(this.c.fp2Conn), verbunden = c !== false && c !== 'false';
        const n = verbunden && wahr(this.val(this.c.fp2));
        if (n === this.z.fp2) return; this.z.fp2 = n; this.aktualisieren(grund || 'FP2 ' + n);
    }
    lux(v, von = 'FP400') { if (von !== this.c.luxVon) return; const l = Number(v); if (!isNaN(l)) this.setze(this.c.luxDp, l, { type: 'number', role: 'value.brightness', unit: 'lx', name: 'FP400: Helligkeit' }); }
    mqtt(st) {
        if (!st) return;
        let p = st.val; if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { return; } }
        if (!p || typeof p !== 'object') return;
        if (p.occupancy_3 !== undefined) this.sensor(p.occupancy_3);
        if (p.targets !== undefined) this.ziele(p.targets, st.ts);
        if (p.illuminance_2 !== undefined) this.lux(p.illuminance_2, 'FP400'); else if (p.illuminance !== undefined) this.lux(p.illuminance, 'FP400');
    }

    // ---------- Wachhalten ----------
    helligkeit(lux) { for (const [bis, h] of this.c.stufen) if (lux <= bis) return h; return 120; }
    zone(da) {
        if (!this.c.wachAn) return;
        if (da) {
            if (this.z.schlaf) { clearTimeout(this.z.schlaf); this.z.schlaf = null; }
            let lux = parseInt(this.val(this.c.zoneAn ? this.c.luxDp : this.c.liveLux), 10); if (isNaN(lux)) lux = 50;
            const h = this.helligkeit(lux);
            this.log(`jemand vor dem Tablet – ${lux} lx → Helligkeit ${h}`);
            this.tablet('screenBrightness', h); this.tablet('screenOn', true); this.tablet('stopScreensaver', true); this.tablet('triggerMotion', true);
            if (this.z.wach) clearInterval(this.z.wach);
            this.z.wach = this.alle(() => this.tablet('triggerMotion', true), this.c.wachTakt);
        } else if (this.z.wach) { clearInterval(this.z.wach); this.z.wach = null; this.log('Tablet-Bereich verlassen – Wachhalten aus'); }
    }
    schoner(an) {
        if (an) {
            if (this.z.schlaf) return;   // Uhr läuft schon
            this.z.schlaf = this.nachher(() => { this.z.schlaf = null; this.log('Bildschirmschoner seit 2 Min → Tiefschlaf'); this.vorSchlafLaden(); this.tablet('forceSleep', true); }, this.c.schlaf);   // kein stopScreensaver hinterher: das weckt den Bildschirm kurz auf (Aufblitzen); beim Wecken wird der Schoner ohnehin beendet
        } else if (this.z.schlaf) { clearTimeout(this.z.schlaf); this.z.schlaf = null; }
    }

    // ---------- Anruf: Bildschirm wecken ----------
    anruf(v) {
        let o = {}; try { o = JSON.parse(v || '{}') || {}; } catch (e) { return; }
        if (o.status === 'klingelt') {
            if (o.seit === this.z.anrufSeit) return; this.z.anrufSeit = o.seit;
            if (this.z.schlaf) { clearTimeout(this.z.schlaf); this.z.schlaf = null; }
            let lux = parseInt(this.val(this.c.zoneAn ? this.c.luxDp : this.c.liveLux), 10); if (isNaN(lux)) lux = 50;
            this.log(`Telefon klingelt – Bildschirm an (Helligkeit ${this.helligkeit(lux)})`);
            this.tablet('screenBrightness', this.helligkeit(lux)); this.tablet('screenOn', true); this.tablet('stopScreensaver', true); this.tablet('triggerMotion', true);
            if (!this.z.anruf) this.z.anruf = this.alle(() => this.tablet('triggerMotion', true), this.c.wachTakt);
        } else if (this.z.anruf) { clearInterval(this.z.anruf); this.z.anruf = null; }
    }

    // ---------- Laden ----------
    // Im Tiefschlaf meldet das Tablet seinen Akkustand kaum noch – darum vor dem Einschlafen schon laden, wenn es knapp wird (≤ Grenze + 15 %)
    vorSchlafLaden() {
        const C = this.c; if (!C.ladeAn || !C.lader) return;
        const b = Number(this.val(C.fully + '.Info.batteryLevel')), r = this.val(C.lader), an = r === true || r === 1 || r === 'true' || r === 'on' || r === 'ON';
        if (isNaN(b) || an || b > C.ladeAb + 15) return;
        this.log(`Akku ${b} % vor dem Tiefschlaf – Ladestecker schon jetzt an (im Tiefschlaf kommen kaum Akkuwerte)`);
        if (this.probe) return; this.schalte(C.lader, true);
    }
    akku(v) {
        const C = this.c, b = Number(v); if (v === null || v === undefined || v === '' || isNaN(b) || !C.lader) return;
        if (!C.ladeAn) return;
        const r = this.val(C.lader), an = r === true || r === 1 || r === 'true' || r === 'on' || r === 'ON';
        // Ladestecker an, Akku aber trotzdem weiter gefallen → Netzteil/Kabel prüfen (einmal melden)
        if (an && b <= C.ladeAb) { const z = this.z; if (!z.ladeSeit) z.ladeSeit = { ts: Date.now(), b };
            const pl = this.val(C.fully + '.Info.plugged'), lange = Date.now() - z.ladeSeit.ts > 30 * 60000 * C.takt;
            if (!z.ladeWarn && lange && (b < z.ladeSeit.b || pl === false)) { z.ladeWarn = true; this.log(`Ladestecker ist seit über 30 Min an, der Akku lädt aber nicht (${z.ladeSeit.b} % → ${b} %${pl === false ? ', Tablet meldet „nicht eingesteckt“' : ''}) – Netzteil/Kabel prüfen`, 'warn'); } }
        if (!an) { this.z.ladeSeit = null; this.z.ladeWarn = false; }
        // „aus“ ist alles, was nicht eindeutig „an“ ist (auch noch kein Wert vom Shelly)
        const neu = b <= C.ladeAb && !an ? true : b >= C.ladeBis && an ? false : null;
        if (neu === null) return;
        this.log(`Akku ${b} % → Ladestecker ${neu ? 'an' : 'aus'}`);
        if (this.probe) return this.log(`Probe: würde Ladestecker ${neu ? 'an' : 'aus'}schalten`);
        this.schalte(C.lader, neu);
    }

    // ---------- App-Knöpfe ----------
    app(a) {
        this.log(`App ${a.app} wird gestartet`);
        this.tablet('startApplication', a.app);
        this.nachher(() => this.tablet('triggerMotion', true), this.c.appWeck);
        this.nachher(() => this.tablet('toForeground', true), this.c.appZurueck);
        if (!this.probe) this.schalte(a.dp, false);
    }

    async start() {
        const C = this.c, teile = [];
        await this.abo(this.cmd('*'));
        if (C.zoneAn && (C.mqtt || C.z2m || C.fp2)) {
            await this.abo(C.zoneDp); await this.abo(C.luxDp); await this.abo(C.quelleDp);
            let weg = '';
            const wege = [];
            if (C.fp2) {
                await this.abo(C.fp2); await this.abo(C.fp2Conn); if (C.fp2Lux) await this.abo(C.fp2Lux);
                if (this.da.has(C.fp2)) {
                    wege.push('FP2');
                    this.on(C.fp2, () => this.fp2Pruefen());
                    this.on(C.fp2Conn, o => { if (o.state.val === false) this.log('homekit-controller getrennt – FP2 zählt nicht, bis er wieder verbunden ist', 'warn'); this.fp2Pruefen('homekit-controller ' + (o.state.val ? 'verbunden' : 'getrennt')); });
                    if (C.fp2Lux) { this.on(C.fp2Lux, o => this.lux(o.state.val, 'FP2')); if (this.val(C.fp2Lux) != null) this.lux(this.val(C.fp2Lux), 'FP2'); }
                    const c = this.val(C.fp2Conn); this.z.fp2 = c !== false && c !== 'false' && wahr(this.val(C.fp2));
                    if (C.fp2Neueste) { await this.fp2Neueste(true); this.alle(() => this.fp2Neueste(), 300000 * C.takt); }
                    const inst = (C.fp2.match(/^[\w-]+\.\d+/) || [''])[0], aw = this.a.config || {};
                    if (inst && !(aw.awAktiv && (aw.awInstanzen || []).some(x => x && String(x.instanz || '').trim() === inst))) this.log(`Tipp: ${inst} im Reiter „Adapter-Wächter“ eintragen – dann wird er bei Verbindungsverlust automatisch neu gestartet`);
                } else this.log(`FP2-Datenpunkt ${C.fp2} nicht gefunden – läuft der homekit-controller und ist der FP2 dort eingebunden?`, 'warn');
            }
            if (C.mqtt) { await this.abo(C.mqtt); }
            if (C.mqtt && this.da.has(C.mqtt)) {
                weg = 'MQTT';
                this.on(C.mqtt, o => this.mqtt(o.state));
                const st = this.getState(C.mqtt); let p = st && st.val;
                if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { p = null; } }
                if (p && p.occupancy_3 !== undefined) { this.z.sensor = wahr(p.occupancy_3); this.z.zaehlt = this.z.sensor; }
                if (p && p.targets !== undefined) { this.z.ziele = zieleLesen(p.targets); this.z.zeit = st.ts; }
            } else if (C.z2m) {
                weg = 'zigbee2mqtt';
                if (C.mqtt) this.log(`${C.mqtt} nicht gefunden – nutze den zigbee2mqtt-Adapter`, 'warn');
                for (const s of ['occupancy_3', 'targets', 'illuminance_2', 'illuminance']) await this.abo(C.z2m + '.' + s);
                this.on(C.z2m + '.occupancy_3', o => this.sensor(o.state.val));
                this.on(C.z2m + '.targets', o => this.ziele(o.state.val, o.state.ts));
                const luxId = this.da.has(C.z2m + '.illuminance_2') ? C.z2m + '.illuminance_2' : C.z2m + '.illuminance';
                this.on(luxId, o => this.lux(o.state.val, 'FP400'));
                this.z.sensor = wahr(this.val(C.z2m + '.occupancy_3')); this.z.zaehlt = this.z.sensor;
                const t = this.getState(C.z2m + '.targets'); if (t) { this.z.ziele = zieleLesen(t.val); this.z.zeit = t.ts; }
            }
            if (weg) { wege.push('FP400 über ' + weg); this.alle(() => this.positionen(), 1000 * C.takt); this.positionen(); }
            else if (C.mqtt || C.z2m) this.log('FP400 nicht gefunden', 'warn');
            if (wege.length) {
                await this.aktualisieren('Start');
                teile.push('Tablet-Zone über ' + wege.join(' + ') + ' (Helligkeit vom ' + C.luxVon + ')');
            } else this.log('weder FP2 noch FP400 gefunden – Tablet-Zone aus', 'warn');
        } else if (C.wachAn) {
            // Zone kommt von außen (Script oder Probebetrieb des Scripts)
            await this.abo(C.liveZone); await this.abo(C.liveLux);
            this.on(C.liveZone, o => this.zone(wahr(o.state.val)));
        }
        if (C.wachAn) {
            await this.abo(C.fully + '.Info.isInScreensaver');
            // Fully meldet den Wert bei jeder Abfrage neu – nur ein Wechsel zählt, sonst startet die 2-Minuten-Uhr immer wieder von vorn
            this.on(C.fully + '.Info.isInScreensaver', o => { if (o.state.val !== null && (!o.oldState || wahr(o.oldState.val) !== wahr(o.state.val))) this.schoner(wahr(o.state.val)); });
            if (wahr(this.val(C.fully + '.Info.isInScreensaver'))) this.schoner(true);
            teile.push('Wachhalten');
        }
        if (C.anrufAn) { await this.abo(C.anrufId); this.on(C.anrufId, o => this.anruf(o.state.val)); teile.push('bei Anruf wecken'); }
        if (C.ladeAn && C.lader) {
            await this.abo(C.lader); await this.abo(C.fully + '.Info.batteryLevel');
            this.on(C.fully + '.Info.batteryLevel', o => this.akku(o.state.val));
            this.nachher(() => this.akku(this.val(C.fully + '.Info.batteryLevel')), 2000 * C.takt);
            // zusätzlich alle 5 Min prüfen: der Akkustand ändert sich im Tiefschlaf teils nur selten, der Stecker kann zwischendurch von Hand geschaltet worden sein
            this.alle(() => this.akku(this.val(C.fully + '.Info.batteryLevel')), 5 * 60000 * C.takt);
            await this.abo(C.fully + '.Info.plugged').catch(() => {});
            teile.push(`Laden ${C.ladeAb}–${C.ladeBis} %`);
        }
        if (C.appsAn && C.apps.length) {
            for (const a of C.apps) { await this.abo(a.dp); this.on(a.dp, o => { if (wahr(o.state.val) && !(o.oldState && wahr(o.oldState.val))) this.app(a); }); }
            teile.push('App-Knöpfe (' + C.apps.map(a => a.app.split('.').pop()).join(', ') + ')');
        }
        if (!teile.length) { this.log('nichts eingerichtet', 'warn'); return false; }
        this.log(`gestartet${this.probe ? ' (Probebetrieb – schaltet nichts, Tablet-Zone nach ' + this.a.namespace + '.probe.Wandtablet)' : ''}: ${teile.join(' · ')}`);
        return true;
    }
}

/** Einstellungen aus den Scripts lesen: q = { zone, wand, apps } */
function wandtabletAusScripten(q) {
    const n = {}, m = (s, re) => { const x = s && re.exec(s); return x ? x[1] : null; };
    if (q.zone) {
        const s = q.zone; n.wtZoneAn = true;
        n.wtMqtt = m(s, /QUELLE_MQTT\s*=\s*'([^']+)'/) || ''; n.wtZ2m = m(s, /const FP400\s*=\s*'([^']+)'/) || '';
        const y = m(s, /Y_MAX\s*=\s*(\d+)/), x = m(s, /X_MAX\s*=\s*(\d+)/), v = m(s, /VOLLSTAENDIG_BIS\s*=\s*(\d+)/);
        if (y) n.wtYMax = Number(y); if (x) { n.wtXLinks = Number(x); n.wtXRechts = Number(x); } if (v) n.wtVollBis = Number(v);
        const z = m(s, /DP_ZONE\s*=\s*'([^']+)\.Tablet_Zone'/); if (z) n.wtFp400Prefix = z;
        if (/NUTZE_FP400\s*=\s*false/.test(s)) { n.wtMqtt = ''; n.wtZ2m = ''; }
        if (!/NUTZE_FP2\s*=\s*false/.test(s)) {
            const f = m(s, /FP2_ZONE\s*=\s*'([^']+)'/); if (f) n.wtFp2Zone = f;
            const l = m(s, /FP2_LUX\s*=\s*'([^']+)'/); if (l) n.wtFp2Lux = l;
            const c = m(s, /FP2_VERBINDUNG\s*=\s*'([^']+)'/); if (c) n.wtFp2Verbindung = c;
        }
        const hv = m(s, /HELLIGKEIT_VON\s*=\s*'(FP2|FP400)'/); if (hv) n.wtLuxVon = hv;
    }
    if (q.wand) {
        const s = q.wand; n.wtWachAn = true; n.wtLadeAn = true;
        n.wtLader = m(s, /dpShellySwitch\s*=\s*'([^']+)'/) || '';
        const f = m(s, /dpBattery\s*=\s*'([^']+)\.Info\.batteryLevel'/); if (f) n.wtFully = f;
        const a = m(s, /batteryLevel\s*<=\s*(\d+)/), b = m(s, /batteryLevel\s*>=\s*(\d+)/); if (a) n.wtLadeAb = Number(a); if (b) n.wtLadeBis = Number(b);
        const st = [...s.matchAll(/raumHelligkeitLux\s*<=\s*(\d+)\)\s*\{\s*zielHelligkeit\s*=\s*(\d+)/g)].map(x => x[1] + ':' + x[2]);
        const sonst = m(s, /\}\s*else\s*\{\s*zielHelligkeit\s*=\s*(\d+)/);
        if (st.length) n.wtHelligkeit = st.concat(sonst ? [sonst] : []).join('; ');
        const w = m(s, /\},\s*(\d{4,6})\);\s*\/\/\s*Alle/); if (w) n.wtWachSek = Number(w) / 1000;
        const sl = m(s, /\},\s*(\d{5,7})\);\s*\/\/\s*\d+\s*Minuten/); if (sl) n.wtSchlafMin = Number(sl) / 60000;
    }
    if (q.apps) n.wtAppsAn = true, n.wtApps = [...q.apps.matchAll(/on\(\{\s*id:\s*(\w+)[\s\S]*?steuereTabletApp\('([^']+)'/g)]
        .map(x => ({ dp: m(q.apps, new RegExp(x[1] + "\\s*=\\s*'([^']+)'")), app: x[2] })).filter(x => x.dp);
    return n;
}

module.exports = { Wandtablet, wandtabletAusScripten, stufenLesen };
