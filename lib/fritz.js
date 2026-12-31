'use strict';
/*
 * Fritzbox – Schritt 6b (vorher Script „Fritz_Direkt“, ersetzt auch den tr-064-Adapter)
 *  <Fritz>.states.wlan24 / wlan50 / wlanGuest / ab    lesen + schalten (Dashboard)
 *  <Fritz>.states.externalIP                          externe IP
 *  <Fritz>.calllists.missed/all/inbound/outbound.json + .count
 *  <Fritz>.anruf.json  live per Anrufmonitor (Port 1012): {status:'klingelt'|'gespräch'|'wählt'|'', nummer, name, an, seit}
 *    – Anrufmonitor einmalig an einem Telefon der Fritzbox mit #96*5* einschalten
 *  <Gast>.SSID / Passwort / Geaendert / NeuesPasswort / NeuBeimEinschalten / Bereit
 *    – neues Zufallspasswort beim Einschalten (abschaltbar) oder per Knopf; weitere Fritzboxen werden angeglichen
 * Benutzer/Passwort der Fritzbox: dieselben wie im Reiter „Anwesenheit“ (verschlüsselt gespeichert).
 * Probebetrieb: liest alles mit und schreibt nach smarthome-dashboard.<inst>.probe.Fritz / .probe.GastWLAN,
 * schaltet aber NICHTS und setzt kein Passwort – „Probe: würde …“ im Log.
 */
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { Basis, zahl } = require('./basis');

const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const tag = (xml, n) => { const m = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(xml || ''); return m ? m[1] : ''; };
const unesc = s => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const xesc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const WLAN = n => [`/upnp/control/wlanconfig${n}`, `urn:dslforum-org:service:WLANConfiguration:${n}`];
const TAM = ['/upnp/control/x_tam', 'urn:dslforum-org:service:X_AVM-DE_TAM:1'];
const ONTEL = ['/upnp/control/x_contact', 'urn:dslforum-org:service:X_AVM-DE_OnTel:1'];
const PW_ZEICHEN = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

class Fritzbox extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Fritzbox');
        this.probe = cfg.fritzProbe !== false;
        this.liveF = (cfg.fritzPrefix || '0_userdata.0.Fritz').replace(/\.$/, '');
        this.liveG = (cfg.gastPrefix || '0_userdata.0.GastWLAN').replace(/\.$/, '');
        this.F = this.probe ? `${adapter.namespace}.probe.Fritz` : this.liveF;
        this.G = this.probe ? `${adapter.namespace}.probe.GastWLAN` : this.liveG;
        const port = zahl(cfg._fritzPort, 49000);
        this.haupt = { name: 'Fritzbox', ip: cfg.fritzIp || '192.168.178.1', port, user: cfg.fritzUser || '', pass: cfg.fritzPass || '' };
        // weitere Fritzboxen: eigene Anmeldung, falls eingetragen – sonst die der Hauptbox
        const zu = cfg.fritzZusatzUser || this.haupt.user, zp = cfg.fritzZusatzPass || this.haupt.pass;
        this.zusatz = (cfg.fritzZusatz || []).filter(b => b && b.ip).map(b => ({ name: b.name || b.ip, ip: b.ip, port: zahl(b._port, port), user: zu, pass: zp, gastNr: 3 }));
        this.anzahl = zahl(cfg.fritzAnrufe, 30); this.minuten = Math.max(1, zahl(cfg.fritzMinuten, 2));
        this.monitorAn = cfg.fritzAnrufmonitor !== false; this.monitorIp = String(cfg.fritzMonitorIp || '').trim() || this.haupt.ip; this.namen = {}; this.cm = {}; this.cmSock = null; this.cmFehler = 0;
        this.pwLaenge = zahl(cfg.gastPwLaenge, 16); this.bereitSek = zahl(cfg.gastBereitSek, 30);
        this.gastNr = 3; this.gastVorher = null; this.letzterStand = ''; this.fehler = {}; this.pwLaeuft = false; this.bereitTimer = null;
        this.schalter = {
            wlan24: { name: 'WLAN 2,4 GHz', lesen: () => this.wlanAn(1), setzen: v => this.tr064(...WLAN(1), 'SetEnable', { NewEnable: v ? 1 : 0 }) },
            wlan50: { name: 'WLAN 5 GHz', lesen: () => this.wlanAn(2), setzen: v => this.tr064(...WLAN(2), 'SetEnable', { NewEnable: v ? 1 : 0 }) },
            wlanGuest: { name: 'Gast-WLAN', lesen: () => this.wlanAn(this.gastNr), setzen: async v => { await this.tr064(...WLAN(this.gastNr), 'SetEnable', { NewEnable: v ? 1 : 0 }); await this.zusatzGast(v); } },
            ab: { name: 'Anrufbeantworter', lesen: async () => tag(await this.tr064(...TAM, 'GetInfo', { NewIndex: 0 }), 'NewEnable') === '1', setzen: v => this.tr064(...TAM, 'SetEnable', { NewIndex: 0, NewEnable: v ? 1 : 0 }) },
        };
    }

    // ---------- TR-064 ----------
    anfrage(opt, body, box) {
        box = box || this.haupt;
        return new Promise((resolve, reject) => {
            const req = http.request(Object.assign({ host: box.ip, port: box.port, timeout: 8000 }, opt), res => {
                let d = ''; res.setEncoding('utf8');
                res.on('data', c => d += c);
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
            });
            req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
            req.on('error', reject);
            req.end(body);
        });
    }
    async tr064(path, service, action, args, box) {
        box = box || this.haupt;
        const inner = Object.entries(args || {}).map(([k, v]) => `<${k}>${xesc(v)}</${k}>`).join('');
        const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${service}">${inner}</u:${action}></s:Body></s:Envelope>`;
        const headers = { 'Content-Type': 'text/xml; charset="utf-8"', 'SOAPACTION': `"${service}#${action}"`, 'Content-Length': Buffer.byteLength(body) };
        let r = await this.anfrage({ path, method: 'POST', headers }, body, box);
        if (r.status === 401) {
            const h = String(r.headers['www-authenticate'] || '');
            const f = k => { const m = new RegExp(`${k}="([^"]*)"`).exec(h); return m ? m[1] : ''; };
            const realm = f('realm'), nonce = f('nonce'), qop = /auth/.test(f('qop')) ? 'auth' : '', nc = '00000001', cnonce = crypto.randomBytes(8).toString('hex');
            const ha1 = md5(`${box.user}:${realm}:${box.pass}`), ha2 = md5(`POST:${path}`);
            const resp = qop ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`);
            headers.Authorization = `Digest username="${box.user}", realm="${realm}", nonce="${nonce}", uri="${path}", response="${resp}"` + (qop ? `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"` : '') + ', algorithm=MD5';
            r = await this.anfrage({ path, method: 'POST', headers }, body, box);
        }
        if (r.status !== 200) throw new Error(`${box === this.haupt ? '' : box.name + ' – '}${action}: HTTP ${r.status}${r.status === 401 ? ' – Benutzer/Passwort falsch?' : ''} ${tag(r.body, 'errorDescription')}`.trim());
        return r.body;
    }
    warnung(t) { if (!this.fehler[t]) this.log(t, 'warn'); this.fehler[t] = true; }

    // ---------- Lesen ----------
    async wlanAn(n) {
        const r = await this.tr064(...WLAN(n), 'GetInfo');
        if (n === this.gastNr) { const ssid = unesc(tag(r, 'NewSSID')); if (ssid) await this.setze(`${this.G}.SSID`, ssid, { type: 'string', role: 'text', write: true, name: 'Name des Gast-WLANs' }); }
        return tag(r, 'NewEnable') === '1';
    }
    async leseSchalter() {
        for (const [k, s] of Object.entries(this.schalter)) {
            try {
                const an = await s.lesen();
                await this.setze(`${this.F}.states.${k}`, an, { type: 'boolean', role: 'switch', write: true, name: s.name });
                if (k === 'wlanGuest') { if (this.gastVorher === false && an) this.gastEingeschaltet(); this.gastVorher = an; }
            } catch (e) { this.warnung(`${s.name}: ${e.message}`); }
        }
    }
    async leseIP() {
        let ip = '';
        try { ip = unesc(tag(await this.tr064('/igdupnp/control/WANIPConn1', 'urn:schemas-upnp-org:service:WANIPConnection:1', 'GetExternalIPAddress'), 'NewExternalIPAddress')); } catch (e) { /* zweiter Weg */ }
        if (!ip) try { ip = unesc(tag(await this.tr064('/upnp/control/wanipconnection1', 'urn:dslforum-org:service:WANIPConnection:1', 'GetExternalIPAddress'), 'NewExternalIPAddress')); } catch (e) { /* egal */ }
        if (ip) await this.setze(`${this.F}.states.externalIP`, ip, { type: 'string', role: 'info.ip', name: 'externe IP' });
    }
    async leseAnrufe() {
        const url = unesc(tag(await this.tr064(...ONTEL, 'GetCallList'), 'NewCallListURL'));
        const u = /^https?:\/\/[^/:]+(?::(\d+))?(\/.*)$/.exec(url);
        if (!u) throw new Error('Anrufliste: unerwartete Antwort');
        const r = await this.anfrage({ port: +u[1] || this.haupt.port, path: u[2] + (u[2].includes('?') ? '&' : '?') + `max=${this.anzahl * 4}`, method: 'GET' });
        if (r.status !== 200) throw new Error(`Anrufliste: HTTP ${r.status}`);
        const anrufe = []; const re = /<Call>([\s\S]*?)<\/Call>/g; let m;
        while ((m = re.exec(r.body))) {
            const c = k => unesc(tag(m[1], k)), type = c('Type');
            if (!['1', '2', '3', '10'].includes(type)) continue;
            const aus = type === '3';
            const e = { id: +c('Id'), type, caller: c('Caller'), called: c('Called'), name: c('Name'), numbertype: c('Numbertype'), device: c('Device'), port: c('Port'),
                date: c('Date'), duration: c('Duration'), count: c('Count'), path: c('Path'), sym: type === '1' ? '>' : aus ? '<' : 'x', external: aus ? c('Called') : c('Caller') };
            if (aus) e.callernumber = c('CallerNumber'); else e.callednumber = c('CalledNumber');
            anrufe.push(e);
        }
        for (const a of anrufe.slice().reverse()) { const n = Fritzbox.nr(a.external); if (n && a.name) this.namen[n] = a.name; }
        const listen = { all: anrufe, missed: anrufe.filter(a => a.type === '2' || a.type === '10'), inbound: anrufe.filter(a => a.type === '1'), outbound: anrufe.filter(a => a.type === '3') };
        const stand = JSON.stringify(anrufe.slice(0, this.anzahl).map(a => a.id));
        if (stand === this.letzterStand) return;
        const erstes = !this.letzterStand; this.letzterStand = stand;
        for (const [k, l] of Object.entries(listen)) {
            await this.setze(`${this.F}.calllists.${k}.json`, JSON.stringify(l.slice(0, this.anzahl)), { type: 'string', role: 'json', name: k + ' json' });
            await this.setze(`${this.F}.calllists.${k}.count`, l.length, { type: 'number', role: 'value', name: k + ' count' });
        }
        if (!erstes && anrufe[0]) { const a = anrufe[0]; this.log(`neuer Anruf: ${a.date} ${a.name || a.external || 'unbekannt'} (${a.sym === 'x' ? 'verpasst' : a.sym === '>' ? 'angenommen' : 'ausgehend'})`); }
    }
    // ---------- Anrufmonitor (Port 1012) ----------
    static nr(s) { let d = String(s || '').replace(/[^\d+]/g, ''); if (d.startsWith('+49')) d = '0' + d.slice(3); else if (d.startsWith('0049')) d = '0' + d.slice(4); return d.replace(/\+/g, ''); }
    nameZu(nummer) { const n = Fritzbox.nr(nummer); if (!n) return ''; if (this.namen[n]) return this.namen[n]; const k = Object.keys(this.namen).find(x => x.length > 6 && (x.endsWith(n.slice(-8)) || n.endsWith(x.slice(-8)))); return k ? this.namen[k] : ''; }
    anrufmonitor() {
        let puffer = '';
        const verbinde = () => {
            if (this.gestoppt) return;
            const s = net.connect({ host: this.monitorIp, port: 1012 }); this.cmSock = s; s.setEncoding('utf8'); s.setKeepAlive(true, 60000);
            s.on('connect', () => { this.log(`Anrufmonitor verbunden (${this.monitorIp}) – „Telefon klingelt“ kommt jetzt sofort`); this.cmFehler = 0; });
            s.on('data', d => { puffer += d; let i; while ((i = puffer.indexOf('\n')) >= 0) { const z = puffer.slice(0, i).trim(); puffer = puffer.slice(i + 1); if (z) this.monitorZeile(z).catch(e => this.warnung(e.message)); } });
            s.on('error', e => { if (!this.cmFehler || this.cmFehler % 12 === 0) this.log(`Anrufmonitor nicht erreichbar (${e.message}) – an einem Telefon der Fritzbox einmal #96*5* wählen, dann verbindet er sich von selbst`, 'warn'); this.cmFehler++; });
            s.on('close', () => { this.cmSock = null; puffer = ''; if (!this.gestoppt) this.nachher(verbinde, Math.min(300000, 15000 * Math.max(1, this.cmFehler))); });
        };
        verbinde();
    }
    async monitorZeile(z) {
        const p = z.split(';'), typ = p[1], id = p[2];
        if (typ === 'RING') this.cm[id] = { status: 'klingelt', nummer: p[3] || '', an: p[4] || '', seit: Date.now() };
        else if (typ === 'CALL') this.cm[id] = { status: 'wählt', nummer: p[5] || '', an: p[4] || '', seit: Date.now() };
        else if (typ === 'CONNECT') { if (this.cm[id]) Object.assign(this.cm[id], { status: 'gespräch', seit: Date.now() }); }
        else if (typ === 'DISCONNECT') { delete this.cm[id]; this.nachher(() => this.leseAnrufe().catch(e => this.warnung(e.message)), 4000); }
        else return;
        const alle = Object.values(this.cm), a = alle.find(x => x.status === 'klingelt') || alle.find(x => x.status === 'gespräch') || alle[0] || null;
        const o = a ? { status: a.status, nummer: a.nummer, name: this.nameZu(a.nummer), an: a.an, seit: a.seit } : { status: '' };
        if (typ === 'RING') this.log(`Telefon klingelt: ${o.name || o.nummer || 'unbekannt'}${o.an ? ' → ' + o.an : ''}`);
        await this.setze(`${this.F}.anruf.json`, JSON.stringify(o), { type: 'string', role: 'json', name: 'Anruf jetzt (Anrufmonitor)' });
    }
    // Anrufmonitor ohne Telefon einschalten: #96*5* über die Wählhilfe der Fritzbox (TR-064 X_VoIP) wählen lassen
    port1012() { return new Promise(res => { const s = net.connect({ host: this.monitorIp, port: 1012 }); const fertig = ok => { try { s.destroy(); } catch (e) { /* egal */ } res(ok); }; s.setTimeout(3000, () => fertig(false)); s.on('connect', () => fertig(true)); s.on('error', () => fertig(false)); }); }
    async monitorEinschalten() {
        if (await this.port1012()) return 'Der Anrufmonitor ist bereits eingeschaltet – nichts zu tun.';
        const VOIP = ['/upnp/control/x_voip', 'urn:dslforum-org:service:X_VoIP:1'];
        try { await this.tr064(...VOIP, 'X_AVM-DE_DialNumber', { 'NewX_AVM-DE_PhoneNumber': '#96*5*' }); }
        catch (e) { throw new Error(`Die Fritzbox hat das Wählen abgelehnt (${e.message}). Bitte in der Fritzbox unter Telefonie → Anrufe → Reiter „Wählhilfe“ den Haken „Wählhilfe verwenden“ setzen und dein IP-Telefon bzw. die FRITZ!App auswählen, dann nochmal drücken. Der Fritzbox-Benutzer braucht das Recht „Sprachnachrichten, Faxnachrichten, FRITZ!App Fon und Anrufliste“.`); }
        await new Promise(r => setTimeout(r, 5000));
        try { await this.tr064(...VOIP, 'X_AVM-DE_DialHangup'); } catch (e) { /* egal */ }
        const ok = await this.port1012();
        if (ok && !this.cmSock && this.monitorAn) this.anrufmonitor();
        return ok ? 'Anrufmonitor eingeschaltet ✔ – der Adapter verbindet sich jetzt.' : 'Gewählt, aber Port 1012 ist noch zu. Klingelt das in der Wählhilfe eingestellte Telefon (IP-Telefon/FRITZ!App), dort einmal abheben – dann wird #96*5* gewählt – und den Knopf nochmal drücken.';
    }
    async stop() { if (this.cmSock) try { this.cmSock.destroy(); } catch (e) { /* egal */ } return super.stop(); }
    async lauf() {
        const vorher = Object.keys(this.fehler).length; this.fehler = {};
        await this.leseSchalter();
        if (!this.probe) try { await this.zusatzAngleichen(); } catch (e) { /* gemeldet */ }
        await this.leseIP();
        try { await this.leseAnrufe(); } catch (e) { this.warnung(e.message); }
        if (vorher && !Object.keys(this.fehler).length) this.log('wieder fehlerfrei erreichbar');
    }

    // ---------- Gast-WLAN ----------
    zufallsPasswort() { let pw = ''; for (let i = 0; i < this.pwLaenge; i++) pw += PW_ZEICHEN[crypto.randomInt(PW_ZEICHEN.length)]; return pw; }
    automatik() { return this.val(`${this.liveG}.NeuBeimEinschalten`) !== false; }
    async neuesPasswort(grund) {
        if (this.probe) return this.log(`Probe: würde ein neues Gast-WLAN-Passwort setzen (${grund})`);
        if (this.pwLaeuft) return; this.pwLaeuft = true;
        try {
            const pw = this.zufallsPasswort();
            await this.tr064(...WLAN(this.gastNr), 'SetSecurityKeys', { NewWEPKey0: '', NewWEPKey1: '', NewWEPKey2: '', NewWEPKey3: '', NewPreSharedKey: '', NewKeyPassphrase: pw });
            const kontrolle = unesc(tag(await this.tr064(...WLAN(this.gastNr), 'GetSecurityKeys'), 'NewKeyPassphrase'));
            if (kontrolle !== pw) throw new Error('Fritzbox meldet ein anderes Passwort zurück');
            await this.zusatzAngleichen(pw);
            await this.setze(`${this.G}.Passwort`, pw, { type: 'string', role: 'text', write: true, name: 'Passwort des Gast-WLANs' });
            await this.setze(`${this.G}.Geaendert`, Date.now(), { type: 'number', role: 'value.time', name: 'Passwort geändert' });
            this.log(`Gast-WLAN: neues Passwort gesetzt und bestätigt (${grund})`);
        } catch (e) { this.log('Gast-WLAN-Passwort: ' + e.message, 'warn'); }
        finally { this.pwLaeuft = false; }
    }
    warteBereit() {
        if (this.bereitTimer) clearTimeout(this.bereitTimer);
        this.setze(`${this.G}.Bereit`, false);
        this.bereitTimer = this.nachher(() => { this.bereitTimer = null; this.setze(`${this.G}.Bereit`, true); this.log('Gast-WLAN bereit – QR-Code kann gescannt werden'); }, this.bereitSek * 1000);
    }
    async gastEingeschaltet() {
        this.warteBereit();
        if (!this.automatik()) return;
        await new Promise(r => this.nachher(r, 5000));
        await this.neuesPasswort('Gast-WLAN eingeschaltet');
        this.warteBereit();
    }
    async zusatzGast(an) {
        for (const b of this.zusatz) try { await this.tr064(...WLAN(b.gastNr), 'SetEnable', { NewEnable: an ? 1 : 0 }, b); } catch (e) { this.warnung(`${b.name}: Gast-WLAN schalten – ${e.message}`); }
    }
    async zusatzAngleichen(pw) {
        if (!this.zusatz.length) return;
        const info = await this.tr064(...WLAN(this.gastNr), 'GetInfo');
        const ssid = unesc(tag(info, 'NewSSID')), an = tag(info, 'NewEnable') === '1';
        if (!pw) pw = unesc(tag(await this.tr064(...WLAN(this.gastNr), 'GetSecurityKeys'), 'NewKeyPassphrase'));
        for (const b of this.zusatz) {
            try {
                const bi = await this.tr064(...WLAN(b.gastNr), 'GetInfo', null, b);
                const bpw = unesc(tag(await this.tr064(...WLAN(b.gastNr), 'GetSecurityKeys', null, b), 'NewKeyPassphrase'));
                let geaendert = false;
                if (ssid && unesc(tag(bi, 'NewSSID')) !== ssid) { await this.tr064(...WLAN(b.gastNr), 'SetSSID', { NewSSID: ssid }, b); geaendert = true; }
                if (pw && bpw !== pw) { await this.tr064(...WLAN(b.gastNr), 'SetSecurityKeys', { NewWEPKey0: '', NewWEPKey1: '', NewWEPKey2: '', NewWEPKey3: '', NewPreSharedKey: '', NewKeyPassphrase: pw }, b); geaendert = true; }
                if ((tag(bi, 'NewEnable') === '1') !== an) { await this.tr064(...WLAN(b.gastNr), 'SetEnable', { NewEnable: an ? 1 : 0 }, b); geaendert = true; }
                if (geaendert) this.log(`${b.name}: Gast-WLAN angeglichen (Name, Passwort, ${an ? 'ein' : 'aus'})`);
            } catch (e) { this.warnung(`${b.name}: Gast-WLAN angleichen – ${e.message}`); }
        }
    }

    // ---------- Schalten aus dem Dashboard ----------
    async schalten(k, v) {
        const s = this.schalter[k];
        if (this.probe) return this.log(`Probe: würde ${s.name} ${v ? 'einschalten' : 'ausschalten'}${k === 'wlanGuest' && v && this.gastVorher !== true && this.automatik() ? ' (vorher neues Passwort)' : ''}`);
        try {
            const gastAn = k === 'wlanGuest' && v && this.gastVorher !== true;
            if (gastAn) { this.warteBereit(); if (this.automatik()) await this.neuesPasswort('vor dem Einschalten'); }
            await s.setzen(v);
            this.log(`${s.name} ${v ? 'eingeschaltet' : 'ausgeschaltet'}`);
            if (k === 'wlanGuest') this.gastVorher = v;
            if (gastAn) this.warteBereit();
        } catch (e) { this.log(`${s.name} schalten: ${e.message}`, 'warn'); }
        this.nachher(() => this.leseSchalter().catch(() => {}), 3000);
    }

    async start() {
        if (!this.haupt.user || !this.haupt.pass) { this.log('bitte im Reiter „Anwesenheit“ Fritzbox-Benutzer und Passwort eintragen', 'error'); return false; }
        for (const m of [this.F + '.*', this.G + '.*', this.liveF + '.states.*', this.liveG + '.*']) await this.abo(m);
        if (!this.probe) {   // Knöpfe/Schalter anlegen, falls es sie noch nicht gibt
            for (const k of Object.keys(this.schalter)) await this.a.setForeignObjectNotExistsAsync(`${this.F}.states.${k}`, { type: 'state', common: { type: 'boolean', role: 'switch', read: true, write: true, name: this.schalter[k].name, def: false }, native: {} });
            await this.a.setForeignObjectNotExistsAsync(`${this.G}.NeuesPasswort`, { type: 'state', common: { type: 'boolean', role: 'button', read: true, write: true, name: 'Neues Gast-WLAN-Passwort', def: false }, native: {} });
            await this.a.setForeignObjectNotExistsAsync(`${this.G}.NeuBeimEinschalten`, { type: 'state', common: { type: 'boolean', role: 'switch', read: true, write: true, name: 'Neues Passwort bei jedem Einschalten', def: true }, native: {} });
        }
        await this.setze(`${this.G}.Bereit`, true, { type: 'boolean', role: 'indicator', name: 'Gast-WLAN bereit' });
        try { await this.tr064(...WLAN(4), 'GetInfo'); this.gastNr = 4; } catch (e) { this.gastNr = 3; }
        for (const b of this.zusatz) { try { await this.tr064(...WLAN(4), 'GetInfo', null, b); b.gastNr = 4; } catch (e) { b.gastNr = 3; } }
        if (!this.probe) try { await this.zusatzAngleichen(); } catch (e) { /* gemeldet */ }
        // Schalter und Knopf im Dashboard (immer die gewohnten Datenpunkte)
        for (const k of Object.keys(this.schalter)) this.on(`${this.liveF}.states.${k}`, o => { if (!o.state.ack) this.schalten(k, o.state.val === true || o.state.val === 'true'); });
        this.on(`${this.liveG}.NeuesPasswort`, o => {
            if (o.state.val !== true || o.state.ack) return;
            if (!this.probe) this.setze(`${this.G}.NeuesPasswort`, false);
            this.warteBereit();
            this.neuesPasswort('Knopf').then(() => { if (this.gastVorher) this.warteBereit(); else this.setze(`${this.G}.Bereit`, true); });
        });
        await this.setze(`${this.F}.anruf.json`, JSON.stringify({ status: '' }), { type: 'string', role: 'json', name: 'Anruf jetzt (Anrufmonitor)' });
        if (this.monitorAn) this.anrufmonitor();
        await this.lauf();
        this.minutenTakt((h, m) => { if (m % this.minuten === 0) this.lauf().catch(e => this.warnung(e.message)); });
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schaltet nichts, schreibt nach ' + this.F + ')' : ''} · Gast-WLAN = WLAN ${this.gastNr}, SSID „${this.val(`${this.G}.SSID`) || ''}“${this.zusatz.length ? ' · weitere: ' + this.zusatz.map(b => b.name).join(', ') : ''}`);
        return true;
    }
}

/** Einstellungen aus dem Script „Fritz_Direkt“ (Benutzer/Passwort kommen aus dem Reiter Anwesenheit) */
function fritzAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const z = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(\\d+)`).exec(src); return m ? Number(m[1]) : undefined; };
    const n = {}, set = (k, v) => { if (v !== undefined) n[k] = v; };
    set('fritzPrefix', s('BASIS')); set('gastPrefix', s('GAST')); set('fritzAnrufe', z('ANZAHL')); set('gastPwLaenge', z('PW_LAENGE')); set('gastBereitSek', z('BEREIT_SEK'));
    const zp = /const\s+ZEITPLAN\s*=\s*'\*\/(\d+)/.exec(src); if (zp) n.fritzMinuten = Number(zp[1]);
    const zb = /const\s+ZUSATZ_BOXEN\s*=\s*\[([\s\S]*?)\];/.exec(src);
    if (zb) n.fritzZusatz = [...zb[1].matchAll(/name:\s*'([^']*)'\s*,\s*ip:\s*'([^']*)'/g)].map(m => ({ name: m[1], ip: m[2] }));
    if (zb) { const u = /user:\s*'([^']+)'/.exec(zb[1]), pw = /pass:\s*'([^']+)'/.exec(zb[1]);
        if (u && !u[1].startsWith('DEIN_')) n.fritzZusatzUser = u[1]; if (pw && !pw[1].startsWith('DEIN_')) n.fritzZusatzPass = pw[1]; }
    const ip = s('FRITZ_IP'); if (ip) n.fritzIp = ip;
    const u = s('FRITZ_USER'), p = s('FRITZ_PASS');
    if (u && !u.startsWith('DEIN_')) n.fritzUser = u;
    if (p && !p.startsWith('DEIN_')) n.fritzPass = p;
    return n;
}
module.exports = { Fritzbox, fritzAusScript };
