'use strict';
/**
 * Eingang & Nacht (ersetzt die Scripts „Nachtcheck“, „Türstatus bei Anwesenheit offen“, „Briefkasten“ und „Doorbird“)
 *  • Nachtcheck: true ab Sonnenuntergang (Beginn), false ab Ende Sonnenaufgang – Standort aus den ioBroker-Systemeinstellungen.
 *    Wird jede Minute neu berechnet: stimmt also auch nach Neustart und Zeitumstellung von selbst.
 *  • Türwächter: Haustür/Kellertür geht auf, während niemand zu Hause ist → Telegram.
 *    NEU: nimmt „Jemand zu Hause“ der Anwesenheit (alle Personen) statt nur zwei Radar-Einträge.
 *  • Briefkasten: kleine Klappe (Bewegungsmelder) → nach 6 s „Post ist da“ (Pushover), große Klappe auf → „geleert“;
 *    gesperrt, solange die große Klappe offen ist und 3 s nach dem Schließen.
 *  • Doorbird-Livebild: kleiner Dienst (Port egLivePort) reicht Livebild, Ton, Tür/Licht der Doorbird ans Dashboard weiter –
 *    Zugangsdaten bleiben im Adapter. Beim Klingeln zeigt das Dashboard dann das Livebild im Vollbild statt der App.
 *  • Doorbird: Klingeln → Tablet an, Doorbird-App, Pushover + Kamerabild, Ansage; nach 60 s (oder wenn niemand mehr vorm Tablet steht)
 *    zurück zum Dashboard. Bewegung draußen → die letzten 3 Bewegungsbilder für das Dashboard.
 */
const { Basis, zahl } = require('./basis');
const http = require('http');

const wahr = v => v === true || v === 1 || v === 'true' || v === '1';
const klappeOffen = v => v === 1 || v === true || v === '1' || v === 'open' || v === 'opened';
const klappeZu = v => v === 0 || v === false || v === '0' || v === 'closed' || v === 'close';
const uhr = () => new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
const bildHtml = b64 => '<img src="data:image/jpeg;base64,' + b64 + '" style="width:100%; height:100%; max-height:100%; object-fit:contain; border-radius:8px;">';

/** Sonnenauf-/-untergang für eine Sonnenhöhe (Grad, negativ = unter dem Horizont) */
function sonneBei(datum, lat, lon, hoehe) {
    const rad = Math.PI / 180, tag = Math.floor((Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()) - Date.UTC(datum.getFullYear(), 0, 0)) / 864e5);
    const g = 2 * Math.PI / 365 * (tag - 1);
    const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dek = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const c = Math.cos((90 - hoehe) * rad) / (Math.cos(lat * rad) * Math.cos(dek)) - Math.tan(lat * rad) * Math.tan(dek);
    if (c > 1) return { immer: 'nacht' }; if (c < -1) return { immer: 'tag' };
    const ha = Math.acos(c) / rad, mitternacht = Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate());
    return { auf: new Date(mitternacht + (720 - 4 * (lon + ha) - eqt) * 60000), unter: new Date(mitternacht + (720 - 4 * (lon - ha) - eqt) * 60000) };
}
/** wie astro „sunriseEnd“ / „sunsetStart“: Sonnenrand berührt den Horizont (−0,3°) */
function istNacht(jetzt, lat, lon) {
    const s = sonneBei(jetzt, lat, lon, -0.3);
    if (s.immer) return s.immer === 'nacht';
    return jetzt < s.auf || jetzt >= s.unter;
}

class Eingang extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Eingang & Nacht');
        this.probe = cfg.egProbe !== false;
        const ns = adapter.namespace, t = zahl(cfg._egTakt, 1), P = `${ns}.probe.Eingang`;
        const fully = (cfg.egFully || 'fullybrowser.0.Tablet_Panel').replace(/\.$/, '');
        // Außenlicht an der Haustür für den Licht-Knopf im Livebild: eigene Angabe (egLicht) oder aus der Haustür-Lichtliste
        // das Licht ohne Bewegungsmelder bzw. mit „außen“ im Namen
        const lis = (cfg.lichter || []).filter(l => l && l.licht);
        const aussen = cfg.egLicht || ((lis.find(l => /au(ß|ss)en/i.test(l.name || '')) || lis.find(l => l.tuer && !l.bwm) || {}).licht) || '';
        this.c = {
            aussenlicht: aussen,
            telegram: cfg.egTelegram === undefined ? 'telegram.0' : cfg.egTelegram, pushover: cfg.egPushover === undefined ? 'pushover.0' : cfg.egPushover,
            nachtAn: cfg.egNachtAn !== false, nachtDp: this.probe ? P + '.Nachtcheck' : (cfg.egNachtDp || '0_userdata.0.Nachtcheck'),
            tuerAn: cfg.egTuerAn !== false, jemand: cfg.egJemand || ((cfg.anwZiel || '0_userdata.0.Anwesenheit').replace(/\.$/, '') + '.Jemand'),
            tueren: (Array.isArray(cfg.egTueren) ? cfg.egTueren : []).filter(x => x && x.name && x.dp).map(x => ({ name: String(x.name).trim(), dp: String(x.dp).trim() })),
            postAn: cfg.egPostAn !== false, postBewegung: cfg.egPostBewegung || '', postKlappe: cfg.egPostKlappe || '',
            postDp: this.probe ? P + '.Briefkasten' : (cfg.egPostPrefix || '0_userdata.0.Briefkasten').replace(/\.$/, ''),
            postFilter: zahl(cfg.egPostFilterSek, 6) * 1000 * t, postNachlauf: 3000 * t,
            klingelAn: cfg.egKlingelAn !== false, klingel: cfg.egKlingelDp || 'doorbird.0.Doorbell.1.trigger', bewegung: cfg.egDbBewegungDp || 'doorbird.0.Motion.trigger',
            dbInstanz: (cfg.egKlingelDp || 'doorbird.0').split('.').slice(0, 2).join('.'),
            bilder: this.probe ? P + '.Doorbird_History' : (cfg.egBilderPrefix || '0_userdata.0.Doorbird_History').replace(/\.$/, ''),
            bildPfad: cfg.egBildPfad || '/opt/iobroker/iobroker-data/files/doorbird.0/Doorbell1_1.jpg',
            fully, app: cfg.egApp === undefined ? 'com.doorbird.doorbird' : cfg.egApp, ansage: cfg.egAnsage === undefined ? 'Es steht jemand an der Haustür' : cfg.egAnsage,
            zone: cfg.egZone || '0_userdata.0.FP400.Tablet_Zone', zurueck: zahl(cfg.egZurueckSek, 60) * 1000 * t, takt: t,
            dbIp: String(cfg.egDbIp || '').trim(), dbUser: String(cfg.egDbUser || '').trim(), dbPass: String(cfg.egDbPass || ''),
            livePort: cfg.egLiveAn === false ? 0 : zahl(cfg.egLivePort, 8097), liveVollbild: cfg.egLiveVollbild !== false,
            liveDp: ns + '.eingang.Klingel_Live',
        };
        this.z = { post: null, sperreBis: 0, zurueck: null, aktiv: false };
    }

    // ---------- Ausgänge (im Probebetrieb nur ins Log) ----------
    telegram(text) {
        if (!this.c.telegram) return;
        if (this.probe) return this.log('Probe: würde Telegram senden: ' + text);
        this.a.sendTo(this.c.telegram, 'send', { text });
    }
    pushover(msg) {
        if (!this.c.pushover) return;
        if (this.probe) return this.log('Probe: würde Pushover senden: ' + msg.message);
        this.a.sendTo(this.c.pushover, 'send', msg);
    }
    tablet(befehl, val) {
        const id = this.c.fully + '.Commands.' + befehl;
        if (!this.da.has(id)) return;
        if (this.probe) return this.log(`Probe: würde Tablet „${befehl}“ = ${val} schalten`);
        this.schalte(id, val);
    }

    // ---------- Nachtcheck ----------
    async nachtPruefen() {
        if (!this.pos) return;
        const n = istNacht(new Date(), this.pos.lat, this.pos.lon);
        if (this.val(this.c.nachtDp) !== n) this.log(`Nachtcheck → ${n} (${n ? 'Sonnenuntergang' : 'Sonnenaufgang'})`);
        await this.setze(this.c.nachtDp, n, { type: 'boolean', role: 'indicator', name: 'Nachtcheck (Sonne untergegangen)' });
    }

    // ---------- Türwächter ----------
    tuer(t, offen) {
        if (!offen) return;
        const j = this.val(this.c.jemand);
        if (j === false) { this.log(`${t.name} geöffnet, niemand zu Hause → Telegram`); this.telegram(`${t.name} offen`); }
    }

    // ---------- Briefkasten ----------
    sperrGrund() {
        if (klappeOffen(this.val(this.c.postKlappe))) return 'große Klappe offen';
        if (Date.now() < this.z.sperreBis) return 'Sicherheitspause nach dem Schließen';
        return null;
    }
    postBewegung(v) {
        if (!wahr(v)) return;
        const g = this.sperrGrund(); if (g) return this.log(`Briefkasten: Bewegung ignoriert – ${g}`);
        if (this.z.post) clearTimeout(this.z.post);
        this.z.post = this.nachher(async () => {
            this.z.post = null;
            const g2 = this.sperrGrund(); if (g2) return this.log(`Briefkasten: Einwurf verworfen – ${g2}`);
            const u = uhr();
            await this.setze(this.c.postDp + '.Briefeinwurf', true, { type: 'boolean', role: 'state', name: 'Post vorhanden' });
            await this.setze(this.c.postDp + '.Briefeinwurf_Zeit', u, { type: 'string', role: 'state', name: 'Uhrzeit letzter Einwurf' });
            this.log('Briefkasten: Einwurf um ' + u);
            this.pushover({ message: `Post ist da!!!!! (${u})`, sound: 'IPhone', priority: 0 });
        }, this.c.postFilter);
    }
    async postKlappe(v) {
        if (klappeOffen(v)) {
            if (this.z.post) { clearTimeout(this.z.post); this.z.post = null; }
            if (this.val(this.c.postDp + '.Briefeinwurf') !== true) return this.log('Briefkasten: große Klappe auf (keine Post gemeldet)');
            await this.setze(this.c.postDp + '.Briefeinwurf', false, { type: 'boolean', role: 'state', name: 'Post vorhanden' });
            await this.setze(this.c.postDp + '.Briefeinwurf_Zeit', '', { type: 'string', role: 'state', name: 'Uhrzeit letzter Einwurf' });
            this.log('Briefkasten: geleert');
            this.pushover({ message: 'Briefkasten wurde geleert', sound: 'IPhone', priority: 0 });
        } else if (klappeZu(v)) this.z.sperreBis = Date.now() + this.c.postNachlauf;
        else this.log(`Briefkasten: unbekannter Wert der großen Klappe ${JSON.stringify(v)}`, 'warn');
    }

    // ---------- Doorbird ----------
    async bildLesen(datei) {
        try { const r = await this.a.readFileAsync(this.c.dbInstanz, datei); const d = r && (r.file || r.data || r); return d && d.length ? Buffer.from(d).toString('base64') : null; }
        catch (e) { this.log(`Doorbird-Bild ${datei} nicht lesbar – ${e.message}`, 'warn'); return null; }
    }
    async bilderRotieren() {
        const b = await this.bildLesen('Motion_1.jpg'); if (!b) return;
        const B = this.c.bilder, html = { type: 'string', role: 'html' };
        const p1 = this.val(B + '.Bild_1_Pfad') || '<p>Kein Bild</p>', p2 = this.val(B + '.Bild_2_Pfad') || '<p>Kein Bild</p>';
        await this.setze(B + '.Bild_3_Pfad', p2, Object.assign({ name: 'HTML Bild 3' }, html));
        await this.setze(B + '.Bild_2_Pfad', p1, Object.assign({ name: 'HTML Bild 2' }, html));
        await this.setze(B + '.Bild_1_Pfad', bildHtml(b), Object.assign({ name: 'HTML Bild 1' }, html));
    }
    async klingelBild() {
        const b = await this.bildLesen('Doorbell1_1.jpg'); if (!b) return;
        await this.setze(this.c.bilder + '.Klingel_Bild_Aktuell', bildHtml(b), { type: 'string', role: 'html', name: 'HTML Klingelbild Aktuell' });
    }
    zumDashboard(grund) {
        this.log(`Doorbird: ${grund} → Tablet zurück zum Dashboard`);
        if (this.live) this.setze(this.c.liveDp, 0);
        this.tablet('toForeground', true);
        this.nachher(() => this.tablet('loadStartURL', true), 1000 * this.c.takt);
        this.z.aktiv = false;
    }
    klingeln() {
        this.log('Doorbird: es hat geklingelt');
        this.z.aktiv = true;
        this.nachher(() => this.klingelBild(), 1500 * this.c.takt);
        this.tablet('screenOn', true);
        if (this.live && this.c.liveVollbild) { this.tablet('toForeground', true); this.setze(this.c.liveDp, Date.now()); }
        else if (this.c.app) this.tablet('startApplication', this.c.app);
        this.pushover({ message: 'Türklingel', sound: 'Doorbird', priority: 0 });
        if (this.c.ansage) this.tablet('textToSpeech', this.c.ansage);
        this.nachher(() => this.pushover({ message: 'Kamerabild', sound: 'none', priority: 0, file: this.c.bildPfad }), 4000 * this.c.takt);
        if (this.z.zurueck) clearTimeout(this.z.zurueck);
        this.z.zurueck = this.nachher(() => { this.z.zurueck = null; if (!wahr(this.val(this.c.zone))) this.zumDashboard(`${this.c.zurueck / 1000 / this.c.takt} s vorbei`); }, this.c.zurueck);
    }
    zone(v) {
        if (!this.z.aktiv || wahr(v)) return;
        this.nachher(() => { if (this.z.aktiv && !this.z.zurueck && !wahr(this.val(this.c.zone))) this.zumDashboard('niemand mehr vorm Tablet'); }, 10000 * this.c.takt);
    }

    // ---------- Doorbird-Livebild fürs Dashboard ----------
    /** Anfrage an die Doorbird (bha-api) mit den Zugangsdaten aus dem Adapter */
    dbAnfrage(pfad, methode = 'GET') {
        const C = this.c;
        return http.request({ host: C.dbIp, port: 80, path: '/bha-api/' + pfad, method: methode, timeout: 8000,
            headers: { Authorization: 'Basic ' + Buffer.from(C.dbUser + ':' + C.dbPass).toString('base64') } });
    }
    liveDienst() {
        const C = this, c = this.c, privat = ip => /^(::ffff:)?(10\.|192\.168\.|127\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$|^f[cd]/i.test(ip || '');
        const kopf = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
        const json = (res, code, o) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, kopf)); res.end(JSON.stringify(o)); };
        // Livebild, Einzelbild und Ton werden durchgereicht (Stream bleibt offen, bis das Dashboard schließt)
        const weiter = (req, res, pfad) => {
            const r = C.dbAnfrage(pfad);
            r.on('response', d => {
                if (d.statusCode !== 200) { d.resume(); return json(res, 502, { ok: false, fehler: 'Doorbird antwortet ' + d.statusCode + (d.statusCode === 401 ? ' – Benutzer/Passwort oder Rechte prüfen' : '') }); }
                res.writeHead(200, Object.assign({ 'Content-Type': d.headers['content-type'] || 'application/octet-stream' }, kopf));
                d.pipe(res);
            });
            r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung')));
            r.on('error', e => { if (!res.headersSent) json(res, 502, { ok: false, fehler: 'Doorbird nicht erreichbar – ' + e.message }); else res.end(); });
            req.on('close', () => r.destroy());
            r.end();
        };
        const kurz = (res, pfad, was) => {
            const r = C.dbAnfrage(pfad);
            r.on('response', d => { d.resume(); const ok = d.statusCode === 200; C.log(`Doorbird: ${was} ${ok ? 'ausgelöst' : 'fehlgeschlagen (' + d.statusCode + ')'} vom Dashboard`); json(res, ok ? 200 : 502, { ok }); });
            r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung')));
            r.on('error', e => json(res, 502, { ok: false, fehler: e.message }));
            r.end();
        };
        this.server = http.createServer((req, res) => {
            try {
                if (req.method === 'OPTIONS') { res.writeHead(204, Object.assign({ 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': '*' }, kopf)); return res.end(); }
                if (!privat(req.socket.remoteAddress)) return json(res, 403, { ok: false, fehler: 'nur aus dem eigenen Netz' });
                const u = new URL(req.url, 'http://x');
                if (u.pathname === '/status') return json(res, 200, { ok: true, klingelt: !!C.val(c.liveDp), licht: c.aussenlicht || null });
                if (u.pathname === '/live') return weiter(req, res, 'video.cgi');
                if (u.pathname === '/bild') return weiter(req, res, 'image.cgi');
                if (u.pathname === '/ton') return weiter(req, res, 'audio-receive.cgi');
                if (req.method !== 'POST') return json(res, 404, { ok: false, fehler: 'unbekannt' });
                if (u.pathname === '/oeffnen') return kurz(res, 'open-door.cgi' + (/^\d$/.test(u.searchParams.get('relais') || '') ? '?r=' + u.searchParams.get('relais') : ''), 'Türöffner');
                if (u.pathname === '/licht') return kurz(res, 'light-on.cgi', 'Licht');
                if (u.pathname === '/schliessen') { C.setze(c.liveDp, 0); return json(res, 200, { ok: true }); }
                json(res, 404, { ok: false, fehler: 'unbekannt' });
            } catch (e) { json(res, 400, { ok: false, fehler: e.message }); }
        });
        this.server.on('error', e => { this.log(`Doorbird-Livebild: Port ${c.livePort} nicht nutzbar – ${e.message}`, 'warn'); this.server = null; this.live = false; });
        this.server.listen(c.livePort, () => this.log(`Doorbird-Livebild: Dashboard holt Bild und Ton über Port ${c.livePort}`));
    }
    async stop() {
        if (this.server) try { this.server.close(); } catch (e) { /* egal */ }
        return super.stop();
    }

    // ---------- Start ----------
    async start() {
        const C = this.c, teile = [];
        if (C.nachtAn) {
            const sys = await this.a.getForeignObjectAsync('system.config').catch(() => null);
            const lat = sys && sys.common && parseFloat(sys.common.latitude), lon = sys && sys.common && parseFloat(sys.common.longitude);
            this.pos = isNaN(lat) || isNaN(lon) ? null : { lat, lon };
            if (!this.pos) this.log('kein Standort in den ioBroker-Systemeinstellungen – Nachtcheck bleibt aus', 'warn');
            else { await this.abo(C.nachtDp); await this.nachtPruefen(); this.alle(() => this.nachtPruefen(), 60000 * C.takt); teile.push('Nachtcheck'); }
        }
        if (C.tuerAn && C.tueren.length) {
            await this.abo(C.jemand);
            for (const t of C.tueren) { await this.abo(t.dp); this.on(t.dp, o => { if (!o.oldState || o.oldState.val !== o.state.val) this.tuer(t, wahr(o.state.val)); }); }
            teile.push('Türwächter (' + C.tueren.map(t => t.name).join(', ') + ')');
        }
        if (C.postAn && C.postBewegung && C.postKlappe) {
            await this.abo(C.postBewegung); await this.abo(C.postKlappe); await this.abo(C.postDp + '.*');
            this.on(C.postBewegung, o => { if (!o.oldState || o.oldState.val !== o.state.val) this.postBewegung(o.state.val); });
            this.on(C.postKlappe, o => { if (!o.oldState || o.oldState.val !== o.state.val) this.postKlappe(o.state.val); });
            teile.push('Briefkasten');
        }
        if (C.livePort > 0 && C.dbUser && C.dbPass) {
            if (!C.dbIp) {   // IP aus dem Doorbird-Adapter übernehmen
                const o = await this.a.getForeignObjectAsync('system.adapter.' + C.dbInstanz).catch(() => null);
                C.dbIp = String((o && o.native && (o.native.birdip || o.native.ip)) || '').trim();
            }
            if (C.dbIp) {
                await this.setze(C.liveDp, 0, { type: 'number', role: 'value.time', name: 'Klingeln: Livebild im Dashboard zeigen (Zeitpunkt, 0 = aus)' });
                await this.abo(C.liveDp);
                this.live = true; this.liveDienst(); teile.push('Doorbird-Livebild');
            } else this.log('Doorbird-Livebild: keine IP der Doorbird gefunden – bitte im Admin eintragen', 'warn');
        }
        if (C.klingelAn && C.klingel) {
            await this.abo(C.klingel); await this.abo(C.bewegung); await this.abo(C.zone); await this.abo(C.bilder + '.*'); await this.abo(C.fully + '.Commands.*');
            this.on(C.klingel, o => { if (wahr(o.state.val) && !(o.oldState && wahr(o.oldState.val))) this.klingeln(); });
            this.on(C.bewegung, o => { if (wahr(o.state.val) && !(o.oldState && wahr(o.oldState.val))) this.nachher(() => this.bilderRotieren(), 1500 * C.takt); });
            this.on(C.zone, o => this.zone(o.state.val));
            teile.push('Doorbird');
        }
        if (!teile.length) { this.log('nichts eingerichtet', 'warn'); return false; }
        this.log(`gestartet${this.probe ? ' (Probebetrieb – schaltet und meldet nichts, schreibt nach ' + this.a.namespace + '.probe.Eingang)' : ''}: ${teile.join(' · ')}`);
        return true;
    }
}

/** Einstellungen aus den Scripts lesen: q = { nacht, tuer, post, door } (Quelltexte, soweit gefunden) */
function eingangAusScripten(q) {
    const n = {}, m = (s, re) => { const x = s && re.exec(s); return x ? x[1] : null; };
    if (q.nacht) { n.egNachtAn = true; const d = m(q.nacht, /nachtcheckId\s*=\s*'([^']+)'/); if (d) n.egNachtDp = d; }
    if (q.tuer) {
        n.egTuerAn = true;
        const h = m(q.tuer, /ID_HAUSTUER\s*=\s*'([^']+)'/), k = m(q.tuer, /ID_KELLERTUER\s*=\s*'([^']+)'/);
        n.egTueren = [h && { name: 'Haustüre', dp: h }, k && { name: 'Kellertüre', dp: k }].filter(Boolean);
    }
    if (q.post) {
        n.egPostAn = true;
        n.egPostBewegung = m(q.post, /ID_MOTION\s*=\s*'([^']+)'/) || ''; n.egPostKlappe = m(q.post, /ID_SHELLY\s*=\s*'([^']+)'/) || '';
        const e = m(q.post, /ID_B_EINWURF\s*=\s*'([^']+)\.Briefeinwurf'/); if (e) n.egPostPrefix = e;
        const f = m(q.post, /FILTER_ZEIT\s*=\s*(\d+)/); if (f) n.egPostFilterSek = Number(f) / 1000;
    }
    if (q.door) {
        n.egKlingelAn = true;
        const s = q.door;
        n.egKlingelDp = m(s, /dpDoorbirdTrigger\s*=\s*'([^']+)'/) || 'doorbird.0.Doorbell.1.trigger';
        n.egDbBewegungDp = m(s, /dpDoorbirdMotion\s*=\s*'([^']+)'/) || 'doorbird.0.Motion.trigger';
        const f = m(s, /dpFullyScreenOn\s*=\s*'([^']+)\.Commands\.screenOn'/); if (f) n.egFully = f;
        const z = m(s, /dpMotionSensor\s*=\s*'([^']+)'/); if (z) n.egZone = z;
        const b = m(s, /BASE_PATH\s*=\s*'([^']+?)\.?'/); if (b) n.egBilderPrefix = b.replace(/\.$/, '');
        const p = m(s, /bildPfad\s*=\s*'([^']+)'/); if (p) n.egBildPfad = p;
        const a = m(s, /setState\(dpFullyStartApp,\s*'([^']+)'/); if (a) n.egApp = a;
        const t = m(s, /setState\(dpFullyTTS,\s*'([^']+)'/); if (t) n.egAnsage = t;
        const w = m(s, /\},\s*(\d{4,6})\);\s*\}\);\s*\/\/\s*TRIGGER 3/); if (w) n.egZurueckSek = Number(w) / 1000;
    }
    return n;
}

module.exports = { Eingang, eingangAusScripten, istNacht, sonneBei };
