'use strict';
/*
 * Anwesenheit – Schritt 2 des Adapters (vorher Script „Anwesenheit_Fritz“)
 *
 * Quellen: UniFi (Echtzeit), Fritzbox (TR-064), radar2, tado-Geofencing, Haustür (Doorbird-Text),
 *          Handy-App (meldet selbst, ob sie im Heim-WLAN ist – kleiner HTTP-Dienst auf appPort).
 * Ergebnis: <ziel>.<Name> (true/false), <ziel>.Anzahl, <ziel>.Jemand, <ziel>.Details.*, <ziel>.Geraete.*
 *
 * Probebetrieb: schreibt nach smarthome-dashboard.<inst>.anwesenheit.* und vergleicht laufend mit
 * dem Ergebnis des bisherigen Scripts (0_userdata.0.Anwesenheit.*). Abweichungen stehen im Log.
 */
const http = require('http');
const crypto = require('crypto');

const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const tag = (xml, n) => { const m = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(xml || ''); return m ? m[1] : ''; };
const xesc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const macNorm = s => String(s || '').toLowerCase().replace(/[^0-9a-f]/g, '');
const HOSTS = ['/upnp/control/hosts', 'urn:dslforum-org:service:Hosts:1'];
const VERLAUF_TAGE = 8;
const uhr = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

class Anwesenheit {
    constructor(adapter, cfg) {
        this.a = adapter;
        const n = (v, d) => { const x = Number(v); return isNaN(x) || v === '' || v == null ? d : x; };
        this.c = {
            fritzIp: cfg.fritzIp || '192.168.178.1', fritzUser: cfg.fritzUser || '', fritzPass: cfg.fritzPass || '',
            personen: (cfg.personen || []).filter(p => p && p.name).map(p => ({
                name: String(p.name).trim(), ip: String(p.ip || '').trim(), mac: String(p.mac || '').trim(),
                geraet: String(p.geraet || '').trim(), radar: String(p.radar || '').trim(), tado: String(p.tado || '').trim() })),
            karenz: n(cfg.karenzMin, 5), radarWeg: n(cfg.radarWegMin, 5), nacht: n(cfg.nachtMin, 30),
            intervall: Math.max(15, n(cfg.intervallSek, 60)), radarAn: cfg.nutzeRadar !== false, tadoAn: cfg.nutzeTado !== false,
            unifiAn: cfg.nutzeUnifi !== false, unifi: cfg.unifiInstanz || 'unifi-network.0',
            tadoMaxAlter: n(cfg.tadoMaxAlterMin, 20), tuerDp: cfg.tuerDp || '', tuerHalte: n(cfg.tuerHalteMin, 20),
            tadoAnkunft: n(cfg.tadoAnkunftMin, 30), ohneTado: n(cfg.ohneTadoMin, 30),
            nachtVon: n(cfg.nachtVon, 23), nachtBis: n(cfg.nachtBis, 7),
            appPort: cfg.appAn === false ? 0 : n(cfg.appPort, 8096), appMax: n(cfg.appMaxMin, 25),
        };
        this.probe = cfg.anwProbe !== false;
        this.script = (cfg.anwZiel || '0_userdata.0.Anwesenheit').replace(/\.$/, '');
        this.P = this.probe ? `${adapter.namespace}.anwesenheit` : this.script;
        this.cache = new Map();        // id -> state
        this.da = new Set();           // vorhandene State-Objekte
        this.handler = new Map();      // id -> [fn]
        this.muster = [];              // abonnierte Muster
        this.zustand = {};
        this.unifiIndex = null; this.unifiIndexTs = 0; this.unifiAbo = new Set();
        this.hostListe = null; this.hostListeTs = 0;
        this.vergleich = {};
        this.laeuft = false; this.nochmal = false;
    }

    // ---------- kleine Umgebung wie im javascript-Adapter ----------
    log(t, lvl = 'info') { (this.a.log[lvl] || this.a.log.info)('Anwesenheit: ' + t); }
    existsState(id) { return !!id && this.da.has(id); }
    getState(id) { return id ? this.cache.get(id) || null : null; }
    bool(id) { const s = this.getState(id); return !!(s && (s.val === true || s.val === 'true' || s.val === 1)); }
    on(id, fn) { if (!this.handler.has(id)) this.handler.set(id, []); this.handler.get(id).push(fn); }
    put(id, v) {
        const s = this.cache.get(id);
        if (s && s.val === v && s.ack) return;
        const now = Date.now();
        this.cache.set(id, { val: v, ack: true, ts: now, lc: s && s.val === v ? s.lc : now });
        this.a.setForeignStateAsync(id, v, true).catch(e => this.log(`${id} nicht schreibbar – ${e.message}`, 'warn'));
    }
    async laden(muster) {
        const objs = await this.a.getForeignObjectsAsync(muster, 'state').catch(() => ({})) || {};
        Object.keys(objs).forEach(id => this.da.add(id));
        const st = await this.a.getForeignStatesAsync(muster).catch(() => ({})) || {};
        for (const [id, s] of Object.entries(st)) if (s) this.cache.set(id, s);
        return Object.keys(objs);
    }
    async abo(muster) { if (this.muster.includes(muster)) return; this.muster.push(muster); await this.laden(muster); this.a.subscribeForeignStates(muster); }
    /** vom Adapter bei jeder Änderung eines abonnierten Datenpunkts aufgerufen */
    stateChange(id, state) {
        if (!this.muster.length) return;
        const alt = this.cache.get(id);
        if (state) { this.da.add(id); this.cache.set(id, state); } else this.cache.delete(id);
        if (!state || (state.from === 'system.adapter.' + this.a.namespace && id.startsWith(this.P + '.'))) return;   // eigene Schreibvorgänge (Haustür-Text vom Adapter zählt)
        const fns = this.handler.get(id); if (fns) fns.forEach(f => { try { f({ id, state, oldState: alt }); } catch (e) { this.log(e.message, 'warn'); } });
    }
    async dpAnlegen(id, val, common) {
        await this.a.setForeignObjectNotExistsAsync(id, { type: 'state', common: Object.assign({ read: true, write: false, def: val }, common), native: {} });
        this.da.add(id);
        if (!this.cache.has(id)) { const s = await this.a.getForeignStateAsync(id).catch(() => null); if (s) this.cache.set(id, s); else this.put(id, val); }
    }

    // ---------- TR-064 ----------
    anfrage(opt, body) {
        return new Promise((resolve, reject) => {
            const req = http.request(Object.assign({ host: this.c.fritzIp, port: 49000, timeout: 8000 }, opt), res => {
                let d = ''; res.setEncoding('utf8');
                res.on('data', c => d += c);
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
            });
            req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
            req.on('error', reject);
            req.end(body);
        });
    }
    async tr064([path, service], action, args) {
        const U = this.c.fritzUser, PW = this.c.fritzPass;
        const inner = Object.entries(args || {}).map(([k, v]) => `<${k}>${xesc(v)}</${k}>`).join('');
        const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${service}">${inner}</u:${action}></s:Body></s:Envelope>`;
        const headers = { 'Content-Type': 'text/xml; charset="utf-8"', 'SOAPACTION': `"${service}#${action}"`, 'Content-Length': Buffer.byteLength(body) };
        let r = await this.anfrage({ path, method: 'POST', headers }, body);
        if (r.status === 401) {
            const h = String(r.headers['www-authenticate'] || '');
            const f = k => { const m = new RegExp(`${k}="([^"]*)"`).exec(h); return m ? m[1] : ''; };
            const realm = f('realm'), nonce = f('nonce'), qop = /auth/.test(f('qop')) ? 'auth' : '', nc = '00000001', cnonce = crypto.randomBytes(8).toString('hex');
            const ha1 = md5(`${U}:${realm}:${PW}`), ha2 = md5(`POST:${path}`);
            const resp = qop ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`);
            headers.Authorization = `Digest username="${U}", realm="${realm}", nonce="${nonce}", uri="${path}", response="${resp}"` + (qop ? `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"` : '') + ', algorithm=MD5';
            r = await this.anfrage({ path, method: 'POST', headers }, body);
        }
        if (r.status === 500 && /714|NoSuchEntry/i.test(r.body)) return null;
        if (r.status !== 200) throw new Error(`${action}: HTTP ${r.status}${r.status === 401 ? ' – Benutzer/Passwort falsch?' : ''} ${tag(r.body, 'errorDescription')}`.trim());
        return r.body;
    }

    async alleGeraete() {
        if (this.hostListe && Date.now() - this.hostListeTs < 5 * 60000) return this.hostListe;
        const x = await this.tr064(HOSTS, 'X_AVM-DE_GetHostListPath', {});
        const pfad = tag(x, 'NewX_AVM-DE_HostListPath');
        if (!pfad) throw new Error('Geräteliste nicht verfügbar');
        const r = await this.anfrage({ path: pfad, method: 'GET' });
        this.hostListe = (r.body.match(/<Item>[\s\S]*?<\/Item>/g) || []).map(it => ({
            ip: tag(it, 'IPAddress'), mac: tag(it, 'MACAddress').toUpperCase(), aktiv: tag(it, 'Active') === '1', name: tag(it, 'HostName') }));
        this.hostListeTs = Date.now();
        return this.hostListe;
    }
    nameMerken(p, name) {
        const z = this.zustand[p.name];
        if (!name || p.geraet || z.name === name) return;
        z.name = name; this.put(`${this.P}.Geraete.${p.name}_Name`, name);
        this.log(`Gerätename vom Handy von ${p.name} gemerkt: ${name}`);
    }
    radarZuletzt(radarId) {
        const basis = radarId.replace(/\._here$/, '');
        for (const k of ['lasthere', '_lasthere', 'lastHere', '_lastHere']) {
            const st = this.getState(basis + '.' + k);
            if (st && st.val) { const v = typeof st.val === 'number' ? st.val : Date.parse(String(st.val).replace('@', 'T')); if (!isNaN(v) && v > 0) return v < 1e12 ? v * 1000 : v; }
        }
        return 0;
    }

    async handyImWlan(p) {
        const ergebnis = await this.handyImWlanEinzeln(p);
        const z = this.zustand[p.name];
        z.fritzListe = false;
        if (ergebnis !== false) return ergebnis;
        const such = (p.geraet || z.name || '').toLowerCase();
        let liste; try { liste = await this.alleGeraete(); } catch (e) { return false; }
        // Feste MAC in den Einstellungen = maßgeblich: nur dieses Gerät zählt (nicht, wer gerade die IP oder den Namen hat)
        const fest = p.mac ? macNorm(p.mac) : '';
        const treffer = fest ? liste.find(h => h.aktiv && macNorm(h.mac) === fest)
            : liste.find(h => h.aktiv && ((z.mac && h.mac === z.mac) || (p.ip && h.ip === p.ip))) ||
              (such ? liste.find(h => h.aktiv && h.name && (p.geraet ? h.name.toLowerCase().includes(such) : h.name.toLowerCase() === such)) : null);
        if (!treffer) {
            const at = p.tado && this.getState(p.tado + '.location.atHome');
            if (at && at.val === true && !z.unifiOnline && (!z.diagTs || Date.now() - z.diagTs > 3600000)) {   // sieht UniFi das Handy, ist alles gut
                z.diagTs = Date.now();
                this.log(`${p.name} laut tado zu Hause, Handy (${z.name || 'Name unbekannt'}, ${z.mac || '?'}, ${p.ip}) nicht aktiv. Aktive Geräte: ` +
                    liste.filter(h => h.aktiv).map(h => `${h.name || '?'} ${h.ip}`).join(', '), 'warn');
            }
            return false;
        }
        if (!z.listeLog) { z.listeLog = true; this.log(`${p.name} – Einzelabfrage meldet "nicht aktiv", Geräteliste meldet ${treffer.name || '?'} (${treffer.ip}) aktiv → zählt als im Netz`); }
        this.nameMerken(p, treffer.name);
        if (!fest && treffer.mac && treffer.mac !== z.mac) {
            z.mac = treffer.mac; this.put(`${this.P}.Geraete.${p.name}_MAC`, treffer.mac);
            this.log(`Handy von ${p.name} über den Gerätenamen gefunden – ${treffer.name}, neue MAC ${treffer.mac}, IP ${treffer.ip}`);
        }
        if (treffer.ip) this.put(`${this.P}.Geraete.${p.name}_IP`, treffer.ip);
        z.fritzListe = true;
        return true;
    }
    async handyImWlanEinzeln(p) {
        const z = this.zustand[p.name];
        if (z.mac) {
            let x = null, macFehler = null;
            try { x = await this.tr064(HOSTS, 'GetSpecificHostEntry', { NewMACAddress: z.mac }); } catch (e) { macFehler = e; }
            if (macFehler && !p.ip) throw macFehler;
            if (x) {
                const ip = tag(x, 'NewIPAddress');
                if (ip) this.put(`${this.P}.Geraete.${p.name}_IP`, ip);
                this.nameMerken(p, tag(x, 'NewHostName'));
                if (tag(x, 'NewActive') === '1') return true;
            }
        }
        if (p.ip) {
            const x = await this.tr064(HOSTS, 'X_AVM-DE_GetSpecificHostEntryByIP', { NewIPAddress: p.ip });
            if (x) {
                const mac = tag(x, 'NewMACAddress');
                if (p.mac && mac && macNorm(mac) !== macNorm(p.mac)) {   // die IP hat gerade ein anderes Gerät
                    if (z.fremdIp !== mac) { z.fremdIp = mac; this.log(`${p.name}: Die IP ${p.ip} hat gerade ein anderes Gerät (${tag(x, 'NewHostName') || '?'}, ${mac}) – zählt nicht, maßgeblich ist die eingetragene MAC ${p.mac}`, 'warn'); }
                    return false;
                }
                if (mac && mac !== z.mac) {
                    z.mac = mac; this.put(`${this.P}.Geraete.${p.name}_MAC`, mac);
                    this.log(`Handy von ${p.name} erkannt – ${tag(x, 'NewHostName') || '?'} (${mac})`);
                }
                if (tag(x, 'NewActive') === '1') { this.nameMerken(p, tag(x, 'NewHostName')); return true; }
                return false;
            }
        }
        return false;
    }

    tadoInfo(p) {
        if (!p.tado || !this.existsState(p.tado + '.location.atHome')) return { gueltig: false };
        const at = this.getState(p.tado + '.location.atHome'), stale = this.getState(p.tado + '.location.stale'), dist = this.getState(p.tado + '.location.relativeDistanceFromHomeFence');
        const aktiv = !this.existsState(p.tado + '.settings.geoTrackingEnabled') || this.bool(p.tado + '.settings.geoTrackingEnabled');
        if (!aktiv || !at || at.val == null || (stale && stale.val === true)) return { gueltig: false };
        if (!stale && (!at.ts || Date.now() - at.ts > this.c.tadoMaxAlter * 60000)) return { gueltig: false, alt: true };
        const d = dist && typeof dist.val === 'number' ? dist.val : null;
        return { gueltig: true, daheim: at.val === true, lc: at.lc || at.ts || 0, naehe: at.val === true ? 100 : d == null ? 0 : Math.max(0, Math.round((1 - Math.min(1, d)) * 100)) };
    }

    verlaufMerken(p, t, da, q) {
        const id = `${this.P}.Details.${p.name}_Verlauf`; let v = [];
        try { const st = this.getState(id); v = st && st.val ? JSON.parse(st.val) : []; } catch (e) { v = []; }
        if (!Array.isArray(v)) v = [];
        v.push({ t, da, q });
        v = v.filter(x => x && x.t > t - VERLAUF_TAGE * 864e5).slice(-200);
        this.put(id, JSON.stringify(v));
    }

    // ---------- UniFi ----------
    unifiIndexBauen() {
        this.unifiIndex = {}; this.unifiIndexTs = Date.now();
        const pre = this.c.unifi + '.';
        for (const id of this.da) {
            if (!id.startsWith(pre)) continue;
            const teile = id.split('.'); const i = teile.findIndex((t, k) => k > 1 && macNorm(t).length === 12 && /^[0-9a-f:_-]+$/i.test(t));
            if (i < 0) continue;
            const basis = teile.slice(0, i + 1).join('.'), mac = macNorm(teile[i]);
            (this.unifiIndex[mac] = this.unifiIndex[mac] || { basis, ids: [] }).ids.push(id);
        }
    }
    unifiInfo(p) {
        if (!this.c.unifiAn) return null;
        if (!this.unifiIndex || Date.now() - this.unifiIndexTs > 10 * 60000) {
            if (this.unifiIndex) this.laden(this.c.unifi + '.*').catch(() => {});   // neue Geräte nachladen
            this.unifiIndexBauen();
        }
        const z = this.zustand[p.name];
        const v = id => { const s = id && this.getState(id); return s ? s.val : null; };
        const macs = new Set((p.mac ? [p.mac] : [z.mac]).filter(Boolean).map(macNorm));
        const kand = Object.entries(this.unifiIndex).filter(([mac, e]) => macs.has(mac) ||
            (!p.mac && p.ip && e.ids.some(id => /\.(ip|ip_?address)$/i.test(id) && v(id) === p.ip)));   // ohne feste MAC: nur die aktuelle IP, nicht die zuletzt gesehene
        if (!kand.length) { if (z.unifiBasis !== '') { z.unifiBasis = ''; this.log(`UniFi kennt das Handy von ${p.name} (${z.mac || p.ip}) nicht – nur Fritzbox/Radar/tado`); } return null; }
        const lesen = e => {
            const finde = re => e.ids.find(id => re.test(id.slice(e.basis.length)));
            const ids = { on: finde(/\.(is_?online|online|is_?connected|connected)$/i), seen: finde(/\.(last_?seen|lastseen)$/i),
                ap: finde(/\.(ap_?name|last_?uplink_?name|uplink_?name|uplink_?device_?name|ap)$/i), ssid: finde(/\.(essid|ssid|wlan_?name|network_?name)$/i), up: finde(/\.uptime$/i) };
            if (ids.on && !this.unifiAbo.has(ids.on)) { this.unifiAbo.add(ids.on); this.on(ids.on, o => { if (!o.oldState || o.oldState.val !== o.state.val) this.lauf(); }); }
            let seen = Number(v(ids.seen)) || 0; if (seen && seen < 1e12) seen *= 1000;
            const onl = ids.on ? v(ids.on) : null;
            const online = onl != null ? (onl === true || onl === 1 || onl === 'true') : !!(seen && Date.now() - seen < 3 * 60000);
            return { basis: e.basis, online, seen, ap: String(v(ids.ap) || ''), ssid: String(v(ids.ssid) || ''), up: Number(v(ids.up)) || 0 };
        };
        const alle = kand.map(([mac, e]) => Object.assign(lesen(e), { mac })).sort((a, b) => (b.online - a.online) || (b.seen - a.seen));
        const u = alle[0], sig = alle.map(x => x.basis).join(',');
        // UniFi kennt die echte MAC des verbundenen Handys – für die Fritzbox übernehmen (z. B. nach Wechsel von zufälliger auf feste MAC)
        if (!p.mac && u.online && /^[0-9a-f]{12}$/.test(u.mac) && u.mac !== macNorm(z.mac)) {
            const neu = u.mac.toUpperCase().match(/../g).join(':'), alt = z.mac;
            z.mac = neu; this.put(`${this.P}.Geraete.${p.name}_MAC`, neu);
            if (!p.geraet && z.name){ z.name = ''; this.put(`${this.P}.Geraete.${p.name}_Name`, ''); }
            this.hostListeTs = 0;
            this.log(`Handy von ${p.name}: UniFi meldet die MAC ${neu}${alt ? ' (bisher ' + alt + ')' : ''} – wird jetzt auch für die Fritzbox verwendet`);
        }
        if (z.unifiSig !== sig) { z.unifiSig = sig; z.unifiBasis = u.basis; this.log(`UniFi für ${p.name} aktiv – ${alle.map(x => x.basis.split('.').pop() + (x.online ? ' (verbunden)' : '')).join(', ')}`); }
        return u;
    }

    // ---------- ein Durchlauf ----------
    lauf() {
        if (this.laeuft) { this.nochmal = true; return Promise.resolve(); }
        this.laeuft = true;
        return this.lauf1().catch(e => this.log(e.message, 'warn')).finally(() => {
            this.laeuft = false;
            if (this.nochmal && !this.gestoppt) { this.nochmal = false; this.lauf(); }
        });
    }
    async lauf1() {
        const P = this.P, C = this.c, jetzt = Date.now();
        let da = 0;
        for (const p of C.personen) {
            const z = this.zustand[p.name];
            const radarId = p.radar && (this.existsState(p.radar) ? p.radar : this.existsState(p.radar.replace(/\._here$/, '')) ? p.radar.replace(/\._here$/, '') : null);
            const radarSeen0 = radarId ? this.radarZuletzt(radarId) : 0;
            const radarRoh = C.radarAn && !!radarId && this.bool(radarId) && (!radarSeen0 || Date.now() - radarSeen0 < C.radarWeg * 60000);
            if (C.radarAn && p.radar && z.radarId !== radarId) { z.radarId = radarId; this.log(radarId ? `Radar für ${p.name} aktiv – ${radarId}` : `kein Radar-Datenpunkt für ${p.name} gefunden (${p.radar})`, radarId ? 'info' : 'warn'); }
            const u = this.unifiInfo(p), unifi = !!(u && u.online);
            // UniFi ist die Echtzeit-Quelle: Hat UniFi das Handy gerade verloren, zählt das Radar nur noch, wenn es das Handy
            // NACH diesem Zeitpunkt gesehen hat (radar2 meldet sonst noch minutenlang „da“ und hält die Anwesenheit künstlich fest).
            const uWeg = u && !u.online && u.seen ? u.seen : 0;
            const radar = radarRoh && (!uWeg || (radarSeen0 && radarSeen0 > uWeg + 30000));
            if (radarRoh && !radar && !z.radarAltLog) { z.radarAltLog = true; this.log(`${p.name}: Radar meldet noch „da“, hat das Handy aber seit dem Verlassen des UniFi-WLANs (${uhr(uWeg)}) nicht mehr gesehen – zählt nicht`); }
            if (radar || !radarRoh) z.radarAltLog = false;
            z.unifiOnline = unifi;
            let wlan = false;
            try { wlan = await this.handyImWlan(p); if (z.fehler) this.log(`Fritzbox-Abfrage für ${p.name} klappt wieder`); z.fehler = 0; z.fehlerText = ''; }
            catch (e) { z.fehler = (z.fehler || 0) + 1; if (e.message !== z.fehlerText || z.fehler % 60 === 0) this.log(`Fritzbox-Abfrage für ${p.name} fehlgeschlagen – ${e.message}`, 'warn'); z.fehlerText = e.message; wlan = null; }
            if (wlan !== null) {
                const alt = this.getState(`${P}.Details.${p.name}_WLAN`);
                if (!alt || alt.val !== wlan) this.log(`Fritzbox meldet Handy von ${p.name} ${wlan ? 'im Netz' : 'nicht im Netz'} (${z.mac || p.ip})`);
                this.put(`${P}.Details.${p.name}_WLAN`, wlan);
            }
            if (u) {
                this.put(`${P}.Details.${p.name}_UniFi`, unifi);
                this.put(`${P}.Details.${p.name}_UniFi_Info`, JSON.stringify({ ap: u.ap, ssid: u.ssid, seen: u.seen, seit: u.online && u.up ? jetzt - u.up * 1000 : 0 }));
            }
            const t = this.tadoInfo(p);
            this.put(`${P}.Details.${p.name}_Naehe`, t.gueltig ? t.naehe : -1);
            const bisherDa = this.bool(`${P}.${p.name}`), seitSt = this.getState(`${P}.Details.${p.name}_Seit`), seitTs = seitSt ? Number(seitSt.val) || 0 : 0;
            const geo = C.tadoAn && t.gueltig && t.daheim && jetzt - t.lc < C.tadoAnkunft * 60000 && t.lc > Math.max(z.wlanTs || 0, bisherDa ? 0 : seitTs);
            const tTxt = !p.tado ? '' : t.gueltig ? (t.daheim ? 'zu Hause' : 'unterwegs (' + t.naehe + ' %)') : t.alt ? 'veraltet' : 'keine Daten';
            if (p.tado) this.put(`${P}.Details.${p.name}_tado`, tTxt);
            const tuer = z.tuer && jetzt - z.tuer < C.tuerHalte * 60000;
            // Handy-App: „im Heim-WLAN“ gilt bis appMax Minuten nach der letzten Meldung (die App meldet sich alle 10 Min)
            // Ausnahme: Die App hat sich seit über 15 Min nicht gemeldet (mehr als ein ausgelassener Takt), weder UniFi noch die
            // Fritzbox sehen das Handy und tado meldet unterwegs → die App wurde wohl beendet bzw. das Handy ist weg; dann nicht die vollen appMax Minuten festhalten.
            const ap = z.app, apAlter = ap ? jetzt - ap.ts : Infinity;
            // Zusätzlich muss tado „unterwegs“ melden: Nachts zu Hause schläft das Handy (App still, WLAN aus) – tado sagt dann „zu Hause“.
            const appVerwaist = !!(ap && apAlter >= 15 * 60000 && !unifi && wlan !== true && (u || wlan === false) && p.tado && t.gueltig && !t.daheim);
            const app = !!(ap && ap.wlan && apAlter < C.appMax * 60000 && !appVerwaist);
            const appWeg = !!(ap && ap.ts > (z.ankunftTs || 0) && (!ap.wlan || apAlter >= C.appMax * 60000 || appVerwaist));
            if (appVerwaist && ap.wlan && !z.appVerwaistLog) { z.appVerwaistLog = true; this.log(`${p.name}: Handy-App hat sich seit ${Math.round(apAlter / 60000)} Min nicht gemeldet, weder UniFi noch Fritzbox sehen das Handy und tado meldet unterwegs – App zählt nicht mehr`); }
            if (!appVerwaist) z.appVerwaistLog = false;
            if (ap) this.put(`${P}.Details.${p.name}_App`, app);
            const quelle = unifi ? 'UniFi' : app ? 'App' : wlan ? 'WLAN' : tuer ? 'Haustür' : radar ? 'Radar' : geo ? 'tado' : '';
            if (unifi || app || wlan || tuer || radar) z.wlanTs = jetzt;
            // „zuletzt bestätigt“: bei der App die Zeit ihrer letzten echten Meldung, nicht die Uhrzeit dieser Prüfung
            if (quelle) { const ges = quelle === 'App' ? ap.ts : jetzt; z.gesehen = jetzt; this.put(`${P}.Details.${p.name}_Quelle`, quelle); this.put(`${P}.Details.${p.name}_ZuletztGesehen`, ges); }

            const bisher = bisherDa;
            let neu = bisher;
            const radarSeen = radarId ? this.radarZuletzt(radarId) : 0;
            if (z.ankunftTs == null) z.ankunftTs = bisherDa ? seitTs : 0;
            // tado hat frisch auf "unterwegs" gewechselt und seitdem sieht keine verlässliche Quelle das Handy → sofort weg.
            // Die Fritzbox zählt hier nicht (führt Handys nach dem Gehen noch ~15–20 Min als aktiv).
            const tadoFrischWeg = C.tadoAn && t.gueltig && !t.daheim && jetzt - t.lc < 3 * 3600e3 && t.lc > z.ankunftTs;
            const sichererKontakt = unifi || app || (tuer && z.tuer > t.lc) || (radarSeen ? radarSeen > t.lc + 60000 : radar);
            const schnellWeg = tadoFrischWeg && !sichererKontakt;
            if (schnellWeg) neu = false;
            else if (quelle) neu = true;
            else if (wlan === false && (!radar || (radarSeen && jetzt - radarSeen > C.radarWeg * 60000)) && bisher && jetzt - z.gesehen > C.karenz * 60000) {
                const h = new Date(jetzt).getHours(), nacht = C.nachtVon > C.nachtBis ? (h >= C.nachtVon || h < C.nachtBis) : (h >= C.nachtVon && h < C.nachtBis);
                const tadoWeg = C.tadoAn && t.gueltig && !t.daheim && t.lc > (z.wlanTs || 0);
                const lange = jetzt - z.gesehen > C.ohneTado * 60000;
                const radarWeg = C.radarAn && !!radarId && (radarSeen ? jetzt - radarSeen > C.radarWeg * 60000 || (!radar && uWeg && radarSeen <= uWeg + 30000) : !radar) && (!nacht || jetzt - z.gesehen > C.nacht * 60000);
                // tado meldet (gültig) „zu Hause“ → nicht über Radar/Zeitablauf abmelden: das Handy schläft bzw. ist nicht im WLAN (z. B. zufällige MAC), ist aber im Geofence
                const tadoDa = C.tadoAn && t.gueltig && t.daheim;
                if (appWeg || (!tadoDa && (tadoWeg || radarWeg || (!nacht && lange)))) neu = false;
                else if (!z.nachtLog) { z.nachtLog = true; this.log(`${p.name} – Handy nicht im WLAN, ${tadoDa ? 'tado meldet „zu Hause“' : 'tado bestätigt "unterwegs" nicht'} → bleibt ${tadoDa ? 'anwesend, solange tado das meldet' : 'vorerst anwesend' + (nacht ? ' (Nacht)' : ' (max. ' + C.ohneTado + ' Min)')}`); }
            }
            if (quelle) z.nachtLog = false;

            if (neu !== bisher && schnellWeg) {
                this.put(`${P}.${p.name}`, false); this.put(`${P}.Details.${p.name}_Seit`, t.lc);
                this.verlaufMerken(p, t.lc, false, 'tado');
                this.log(`${p.name} ist jetzt abwesend (tado: unterwegs seit ${uhr(t.lc)}, keine andere Quelle sieht das Handy seitdem)`);
            } else if (neu !== bisher) {
                if (neu) z.ankunftTs = jetzt;
                const tadoGrund = C.tadoAn && t.gueltig && !t.daheim && t.lc > (z.wlanTs || 0);
                const appGrund = !neu && appWeg;
                this.put(`${P}.${p.name}`, neu);
                this.put(`${P}.Details.${p.name}_Seit`, jetzt);
                this.verlaufMerken(p, jetzt, neu, neu ? quelle : (appGrund ? 'App' : tadoGrund ? 'tado' : C.radarAn && radarId ? 'Radar' : 'WLAN'));
                this.log(`${p.name} ist jetzt ${neu ? 'anwesend' : 'abwesend'}${neu ? ' (' + quelle + ')' : appGrund ? ' (Handy-App: ' + (z.app.wlan ? 'meldet sich seit ' + C.appMax + ' Min nicht mehr' : 'Heim-WLAN verlassen um ' + uhr(z.app.ts)) + ', UniFi und Fritzbox sehen das Handy nicht)' : tadoGrund ? ' (tado: unterwegs, Handy nicht im WLAN)' : C.radarAn && radarId ? ' (weder ' + (z.unifiBasis ? 'UniFi, ' : '') + 'Radar noch Fritzbox sehen das Handy)' : ' (Handy seit ' + C.ohneTado + ' Min nicht im WLAN)'}`);
            }
            if (neu) da++;
            if (this.probe) this.vergleichen(p, neu);
        }
        this.put(`${P}.Anzahl`, da);
        this.put(`${P}.Jemand`, da > 0);
    }

    // ---------- Handy-App: meldet selbst „im Heim-WLAN“ / „verlassen“ ----------
    /** GET /anwesenheit?name=Anna&wlan=1&grund=start|da|weg  ·  GET /personen  – nur aus dem eigenen Netz */
    appDienst() {
        const C = this.c, privat = ip => /^(::ffff:)?(10\.|192\.168\.|127\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$|^f[cd]/i.test(ip || '');
        const antwort = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
        this.server = http.createServer((req, res) => {
            try {
                if (!privat(req.socket.remoteAddress)) return antwort(res, 403, { ok: false, fehler: 'nur aus dem eigenen Netz' });
                const u = new URL(req.url, 'http://x');
                if (u.pathname === '/personen') return antwort(res, 200, { ok: true, personen: C.personen.map(p => p.name) });
                if (u.pathname !== '/anwesenheit') return antwort(res, 404, { ok: false, fehler: 'unbekannt' });
                const name = String(u.searchParams.get('name') || '').trim().toLowerCase();
                const p = C.personen.find(x => x.name.toLowerCase() === name);
                if (!p) return antwort(res, 404, { ok: false, fehler: 'Person nicht eingetragen', personen: C.personen.map(x => x.name) });
                const wlan = /^(1|true|ja)$/i.test(u.searchParams.get('wlan') || ''), grund = String(u.searchParams.get('grund') || '').slice(0, 20);
                this.appMeldung(p, wlan, grund);
                antwort(res, 200, { ok: true, name: p.name, wlan, anwesend: this.bool(`${this.P}.${p.name}`) });
            } catch (e) { antwort(res, 400, { ok: false, fehler: e.message }); }
        });
        this.server.on('error', e => { this.log(`Handy-App: Port ${C.appPort} nicht nutzbar – ${e.message}`, 'warn'); this.server = null; });
        this.server.listen(C.appPort, () => this.log(`Handy-App: Meldungen werden auf Port ${C.appPort} angenommen`));
    }
    appMeldung(p, wlan, grund) {
        const z = this.zustand[p.name]; if (!z) return;
        const vorher = z.app;
        z.app = { wlan, ts: Date.now(), grund };
        this.put(`${this.P}.Details.${p.name}_App_Zuletzt`, z.app.ts);
        if (!vorher || vorher.wlan !== wlan) this.log(`Handy-App von ${p.name}: ${wlan ? 'im Heim-WLAN' : 'Heim-WLAN verlassen'}${grund ? ' (' + grund + ')' : ''}`);
        // sofort prüfen bei Wechsel, bei „verlassen“ und wenn die Person gerade als abwesend gilt (z. B. App nach Pause wieder da)
        if (!vorher || vorher.wlan !== wlan || !wlan || !this.bool(`${this.P}.${p.name}`)) this.lauf();
    }

    /** Probebetrieb: eigenes Ergebnis gegen das bisherige Script halten */
    vergleichen(p, neu) {
        const s = this.getState(`${this.script}.${p.name}`); if (!s) return;
        const alt = s.val === true || s.val === 'true' || s.val === 1, v = this.vergleich[p.name];
        const txt = x => x ? 'anwesend' : 'abwesend';
        if (alt !== neu && !v) {
            this.vergleich[p.name] = Date.now();
            this.log(`Vergleich ${p.name}: Adapter ${txt(neu)}, Script ${txt(alt)} – Unterschied ab ${uhr(Date.now())}`);
        } else if (alt === neu && v) {
            delete this.vergleich[p.name];
            const min = Math.round((Date.now() - v) / 60000);
            this.log(`Vergleich ${p.name}: wieder gleich (${txt(neu)}) – Unterschied dauerte ${min < 1 ? 'unter 1' : min} Min`);
        }
        this.put(`${this.a.namespace}.anwesenheit.Vergleich`, Object.keys(this.vergleich).length
            ? Object.entries(this.vergleich).map(([n, t]) => `${n}: abweichend seit ${uhr(t)}`).join(', ') : 'gleich');
    }

    // ---------- Start / Stopp ----------
    async start() {
        const C = this.c, P = this.P;
        if (!C.fritzUser || !C.fritzPass) { this.log('bitte im Admin unter „Anwesenheit“ Fritzbox-Benutzer und Passwort eintragen', 'error'); return false; }
        if (!C.personen.length) { this.log('noch keine Personen eingetragen (Admin → Anwesenheit)', 'warn'); return false; }
        await this.abo(P + '.*');
        if (this.probe) {
            await this.dpAnlegen(`${this.a.namespace}.anwesenheit.Vergleich`, '', { type: 'string', role: 'text', name: 'Vergleich mit dem bisherigen Script' });
            await this.abo(this.script + '.*');
        }
        await this.dpAnlegen(`${P}.Anzahl`, 0, { type: 'number', role: 'value', name: 'Personen zu Hause' });
        await this.dpAnlegen(`${P}.Jemand`, false, { type: 'boolean', role: 'indicator', name: 'Jemand zu Hause' });
        if (C.unifiAn) { await this.abo(C.unifi + '.*'); this.unifiIndexBauen(); }
        for (const p of C.personen) {
            const D = `${P}.Details.${p.name}_`, G = `${P}.Geraete.${p.name}_`;
            await this.dpAnlegen(`${P}.${p.name}`, false, { type: 'boolean', role: 'indicator', name: p.name + ' zu Hause' });
            await this.dpAnlegen(D + 'Seit', 0, { type: 'number', role: 'value.time', name: 'Status seit' });
            await this.dpAnlegen(D + 'ZuletztGesehen', 0, { type: 'number', role: 'value.time', name: 'Handy zuletzt gesehen' });
            await this.dpAnlegen(D + 'Quelle', '', { type: 'string', role: 'text', name: 'erkannt über' });
            await this.dpAnlegen(D + 'WLAN', false, { type: 'boolean', role: 'indicator', name: 'Handy laut Fritzbox im Netz' });
            await this.dpAnlegen(D + 'tado', '', { type: 'string', role: 'text', name: 'tado meldet' });
            await this.dpAnlegen(D + 'UniFi', false, { type: 'boolean', role: 'indicator', name: 'Handy laut UniFi im WLAN' });
            await this.dpAnlegen(D + 'UniFi_Info', '{}', { type: 'string', role: 'json', name: 'UniFi: Access Point, WLAN, zuletzt gesehen' });
            await this.dpAnlegen(D + 'Verlauf', '[]', { type: 'string', role: 'json', name: 'Verlauf Kommen/Gehen (JSON)' });
            await this.dpAnlegen(D + 'App', false, { type: 'boolean', role: 'indicator', name: 'Handy-App meldet: im Heim-WLAN' });
            await this.dpAnlegen(D + 'App_Zuletzt', 0, { type: 'number', role: 'value.time', name: 'Handy-App: letzte Meldung' });
            await this.dpAnlegen(D + 'Naehe', 0, { type: 'number', role: 'value', unit: '%', name: 'Nähe zum Haus (tado)' });
            await this.dpAnlegen(G + 'MAC', p.mac || '', { type: 'string', role: 'text', name: 'MAC-Adresse Handy' });
            await this.dpAnlegen(G + 'IP', p.ip || '', { type: 'string', role: 'text', name: 'IP-Adresse Handy' });
            await this.dpAnlegen(G + 'Name', p.geraet || '', { type: 'string', role: 'text', name: 'Gerätename Handy (Fritzbox)' });
            const seit = this.getState(D + 'Seit'), stat = this.getState(`${P}.${p.name}`);
            if ((!seit || !seit.val) && stat && stat.lc) this.put(D + 'Seit', stat.lc);
            const gemerkt = this.getState(G + 'MAC'), zg = this.getState(D + 'ZuletztGesehen'), gname = this.getState(G + 'Name');
            this.zustand[p.name] = { gesehen: zg && zg.val ? Number(zg.val) : (this.bool(`${P}.${p.name}`) ? Date.now() : 0),
                mac: (p.mac || (gemerkt && gemerkt.val) || '').toUpperCase(), name: p.geraet || (gname && gname.val) || '', wlanTs: zg && zg.val ? Number(zg.val) : 0 };
            if (p.mac) this.put(G + 'MAC', p.mac.toUpperCase());
            if (C.radarAn && p.radar) {
                const basis = p.radar.replace(/\._here$/, '');
                await this.abo(basis); await this.abo(basis + '.*');
                [p.radar, basis].forEach(id => this.on(id, o => { if (o.state.val === true && (!o.oldState || o.oldState.val !== true)) this.lauf(); }));
            }
            if (C.tadoAn && p.tado) {
                await this.abo(p.tado + '.*');
                this.on(p.tado + '.location.atHome', o => { if (o.state.val === true && (!o.oldState || o.oldState.val !== true)) this.lauf(); });
            }
        }
        if (C.tuerDp) {
            await this.abo(C.tuerDp);
            this.on(C.tuerDp, o => {
                const t = String(o.state.val || '');
                const p = C.personen.find(x => new RegExp('\\b' + x.name + '\\b', 'i').test(t));
                if (!p || /per App|Zugangslink|HomeKit/i.test(t)) return;   // per App/Zugangslink auch von unterwegs möglich
                this.zustand[p.name].tuer = Date.now();
                this.log(`${p.name} hat die Haustür geöffnet → zu Hause`);
                this.lauf();
            });
        }
        if (C.appPort > 0) this.appDienst();
        await this.lauf();
        this.timer = setInterval(() => this.lauf(), C.intervall * 1000);
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schreibt nach ' + P + ', vergleicht mit ' + this.script + ')' : ' – schreibt nach ' + P} · ${C.personen.map(p => p.name).join(', ')} · Karenzzeit ${C.karenz} Min`);
        return true;
    }
    stop() {
        this.gestoppt = true;
        if (this.timer) clearInterval(this.timer);
        if (this.server) try { this.server.close(); } catch (e) { /* egal */ }
        for (const m of this.muster) try { this.a.unsubscribeForeignStates(m); } catch (e) { /* egal */ }
        this.muster = [];
    }
}

/** Einstellungen aus dem bisherigen Script „Anwesenheit_Fritz“ lesen (für den Knopf im Admin) */
async function ausScriptLesen(adapter) {
    const objs = await adapter.getForeignObjectsAsync('script.js.*', 'script') || {};
    const kand = Object.values(objs).filter(o => o && o.common && /const PERSONEN\s*=/.test(o.common.source || '') && /FRITZ_USER/.test(o.common.source || ''));
    if (!kand.length) throw new Error('Kein Script mit „const PERSONEN“ und „FRITZ_USER“ gefunden.');
    kand.sort((a, b) => (b.common.enabled ? 1 : 0) - (a.common.enabled ? 1 : 0));
    const o = kand[0], src = o.common.source;
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const z = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(-?[\\d.]+)`).exec(src) || new RegExp(`\\b${n}\\s*=\\s*(-?[\\d.]+)`).exec(src); return m ? Number(m[1]) : undefined; };
    const b = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*(true|false)`).exec(src); return m ? m[1] === 'true' : undefined; };
    const m = /const\s+PERSONEN\s*=\s*\[([\s\S]*?)\];/.exec(src);
    const personen = [];
    if (m) for (const blk of m[1].match(/\{[^{}]*\}/g) || []) {
        const f = k => { const r = new RegExp(`\\b${k}\\s*:\\s*'([^']*)'`).exec(blk); return r ? r[1] : ''; };
        if (f('name')) personen.push({ name: f('name'), ip: f('ip'), mac: f('mac'), geraet: f('geraet'), radar: f('radar'), tado: f('tado') });
    }
    if (!personen.length) throw new Error('Im Script „' + o.common.name + '“ keine Personen gefunden.');
    const n = { personen };
    const set = (k, v) => { if (v !== undefined) n[k] = v; };
    set('fritzIp', s('FRITZ_IP'));
    const u = s('FRITZ_USER'), pw = s('FRITZ_PASS');
    if (u && !u.startsWith('DEIN_')) n.fritzUser = u;
    if (pw && !pw.startsWith('DEIN_')) n.fritzPass = pw;
    set('karenzMin', z('KARENZ_MIN')); set('radarWegMin', z('RADAR_WEG_MIN')); set('nachtMin', z('NACHT_MIN'));
    set('intervallSek', z('INTERVALL_SEK')); set('tadoMaxAlterMin', z('TADO_MAX_ALTER_MIN')); set('tuerHalteMin', z('TUER_HALTE_MIN'));
    set('tadoAnkunftMin', z('TADO_ANKUNFT_MIN')); set('ohneTadoMin', z('OHNE_TADO_MIN')); set('nachtVon', z('NACHT_VON')); set('nachtBis', z('NACHT_BIS'));
    set('nutzeRadar', b('NUTZE_RADAR')); set('nutzeTado', b('NUTZE_TADO')); set('nutzeUnifi', b('NUTZE_UNIFI'));
    set('unifiInstanz', s('UNIFI')); set('tuerDp', s('TUER_DP'));
    return { native: n, script: o._id, name: o.common.name, enabled: !!o.common.enabled, mitPasswort: !!n.fritzPass };
}

module.exports = { Anwesenheit, ausScriptLesen };
