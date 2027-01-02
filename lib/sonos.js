'use strict';
/*
 * Sonos – Schritt 6c (vorher Script „Sonos_Direkt“, ersetzt den Sonos-Adapter und die Scripts „Lautsprecher“/„Ansagelautstärke“)
 *  Lautsprecher direkt über Port 1400: <Sonos>.<IP mit _>.state, current_title, …, volume, play, favorites_play, add_to_group …
 *  Ein/Aus-Knopf + Künstler/Titel (<Knopf>.Ein/Aus, current_artist, current_title)
 *  Lautstärke-Regel: Lautsprecher startet → leise (11), stoppt → Ansagelautstärke (30); Alexa im selben Sonos zieht mit;
 *  wer einer Gruppe beitritt, bekommt die Lautstärke des Gruppenleiters.
 * Probebetrieb: liest alles mit (smarthome-dashboard.<inst>.probe.Sonos …), sendet aber KEINEN Befehl an die Lautsprecher
 * und stellt keine Alexa-Lautstärke – „Probe: würde …“ im Log.
 */
const http = require('http');
const { Basis, zahl } = require('./basis');

const READ = {
    alive: ['boolean', false, 'indicator.reachable'], state: ['string', '', 'media.state'], state_simple: ['boolean', false, 'media.state'],
    current_title: ['string', '', 'media.title'], current_artist: ['string', '', 'media.artist'], current_album: ['string', '', 'media.album'],
    current_station: ['string', '', 'media.station'], current_cover: ['string', '', 'media.cover'], current_duration: ['number', 0, 'media.duration'],
    current_elapsed: ['number', 0, 'media.elapsed'], current_type: ['number', 0, 'value'], coordinator: ['string', '', 'text'], members: ['string', '', 'text'],
    membersChannels: ['string', '', 'text'], favorites_list_array: ['string', '[]', 'json'], zone_name: ['string', '', 'text'], favorite_loaded: ['string', '', 'text'],
};
const WRITE = {
    volume: ['number', 0, 'level.volume'], group_volume: ['number', 0, 'level.volume.group'], muted: ['boolean', false, 'media.mute'],
    play: ['boolean', false, 'button.play'], pause: ['boolean', false, 'button.pause'], stop: ['boolean', false, 'button.stop'],
    next: ['boolean', false, 'button.next'], prev: ['boolean', false, 'button.prev'], favorites_set: ['string', '', 'text'],
    favorites_play: ['string', '', 'text'], add_to_group: ['string', '', 'text'], remove_from_group: ['string', '', 'text'],
};
const SVC = {
    AVTransport: '/MediaRenderer/AVTransport/Control', RenderingControl: '/MediaRenderer/RenderingControl/Control',
    GroupRenderingControl: '/MediaRenderer/GroupRenderingControl/Control', ZoneGroupTopology: '/ZoneGroupTopology/Control', ContentDirectory: '/MediaServer/ContentDirectory/Control',
};
const SCHREIBT = /^(Set|Play|Pause|Stop|Next|Previous|Remove|Add|Become|Snapshot)/;
const RADIO = /^(x-sonosapi-stream|x-sonosapi-radio|x-rincon-mp3radio|aac:|hls-radio|x-sonosapi-hls|x-sonos-http:.*\.m3u8)/i;
const unesc = s => String(s == null ? '' : s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const xesc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (xml, name) => { const m = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`).exec(xml || ''); return m ? m[1] : ''; };
const attr = (t, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(t); return m ? unesc(m[1]) : ''; };
const secs = t => { const p = String(t || '').split(':').map(Number); return p.length === 3 && p.every(n => !isNaN(n)) ? p[0] * 3600 + p[1] * 60 + p[2] : 0; };
const idOf = ip => ip.replace(/\./g, '_');

class Sonos extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Sonos');
        this.probe = cfg.sonosProbe !== false;
        this.liveB = (cfg.sonosPrefix || '0_userdata.0.SonosDirekt').replace(/\.$/, '');
        this.liveK = (cfg.sonosKnopfPrefix || '0_userdata.0.Sonos_Lautstärke').replace(/\.$/, '');
        this.B = this.probe ? `${adapter.namespace}.probe.SonosDirekt` : this.liveB;
        this.K = this.probe ? `${adapter.namespace}.probe.Sonos_Lautstaerke` : this.liveK;
        this.players = (cfg.sonosPlayer || []).filter(p => p && p.ip).map(p => ({ ip: String(p.ip).trim(), name: p.name || p.ip, alexa: p.alexa || '' }));
        this.port = zahl(cfg._sonosPort, 1400);
        this.knopfIp = cfg.sonosKnopfIp || (this.players[0] && this.players[0].ip) || '';
        this.volAn = zahl(cfg.sonosVolAn, 11); this.volAus = zahl(cfg.sonosVolAus, 30);
        this.ausblenden = String(cfg.sonosAusblenden || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        this.pollMs = zahl(cfg.sonosPollMs, 2500); this.topoMs = zahl(cfg._sonosTopoMs, 15000); this.favMs = zahl(cfg._sonosFavMs, 120000);
        this.offlineSek = zahl(cfg.sonosOfflineSek, 90); this.takt = zahl(cfg._sonosTakt, 1);
        this.P = {}; this.uuidIp = {}; this.favorites = []; this.doppelt = ''; this.pollBusy = false; this.schnellBusy = false; this.leereTimer = null;
        this.letzte = {}; this.spielt = {}; this.geladen = {}; this.alterLeiter = {};
        this.players.forEach(p => { this.P[p.ip] = { ip: p.ip, name: p.name, uuid: '', coordIp: p.ip, fails: 0 }; });
    }
    dp(ip, k) { return `${this.B}.${idOf(ip)}.${k}`; }
    liveDp(ip, k) { return `${this.liveB}.${idOf(ip)}.${k}`; }
    coordOf(ip) { return (this.P[ip] && this.P[ip].coordIp) || ip; }
    nameOf(ip) { return (this.P[ip] || {}).name || ip; }
    put(id, v) { return this.setze(id, v); }
    warte(ms) { return new Promise(r => this.nachher(r, ms * this.takt)); }

    soap(ip, service, action, args) {
        if (this.probe && SCHREIBT.test(action)) {
            const a = Object.entries(args || {}).filter(([k]) => !/MetaData|InstanceID|Channel/.test(k)).map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(', ');
            this.log(`Probe: würde ${this.nameOf(ip)}: ${action}${a ? ' (' + a + ')' : ''}`);
            return Promise.resolve('');
        }
        args = Object.assign(service === 'ZoneGroupTopology' || service === 'ContentDirectory' ? {} : { InstanceID: 0 }, args || {});
        const inner = Object.entries(args).map(([k, v]) => `<${k}>${xesc(v)}</${k}>`).join('');
        const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:${service}:1">${inner}</u:${action}></s:Body></s:Envelope>`;
        return new Promise((resolve, reject) => {
            const req = http.request({ host: ip, port: this.port, path: SVC[service], method: 'POST', timeout: 4000,
                headers: { 'Content-Type': 'text/xml; charset="utf-8"', 'SOAPACTION': `"urn:schemas-upnp-org:service:${service}:1#${action}"`, 'Content-Length': Buffer.byteLength(body) } }, res => {
                let d = ''; res.setEncoding('utf8');
                res.on('data', c => d += c);
                res.on('end', () => res.statusCode === 200 ? resolve(d) : reject(new Error(`${action} HTTP ${res.statusCode} Fehler ${tag(d, 'errorCode') || '?'}`)));
            });
            req.on('timeout', () => req.destroy(new Error(`${action} Zeitüberschreitung`)));
            req.on('error', reject);
            req.end(body);
        });
    }
    alexa(id, v) {
        if (!id) return;
        if (this.probe) return this.log(`Probe: würde Alexa-Lautstärke ${id.split('.').slice(-3, -2)[0] || id} auf ${v} stellen`);
        this.schalte(id, v);
    }

    // ---------- Gruppen ----------
    async topologie() {
        for (const p of this.players) {
            try {
                const xml = unesc(tag(await this.soap(p.ip, 'ZoneGroupTopology', 'GetZoneGroupState'), 'ZoneGroupState'));
                const groups = []; const reG = /<ZoneGroup\s[^>]*>([\s\S]*?)<\/ZoneGroup>/g; let g;
                while ((g = reG.exec(xml))) {
                    const head = g[0].slice(0, g[0].indexOf('>') + 1), coordUuid = attr(head, 'Coordinator'), members = [];
                    const reM = /<ZoneGroupMember\s[^>]*>/g; let m;
                    while ((m = reM.exec(g[1]))) {
                        const t = m[0], uuid = attr(t, 'UUID'), ipm = /\/\/([\d.]+):/.exec(attr(t, 'Location'));
                        if (attr(t, 'Invisible') === '1') continue;
                        if (uuid && ipm) this.uuidIp[uuid] = ipm[1];
                        members.push({ uuid, ip: ipm ? ipm[1] : '', name: attr(t, 'ZoneName') });
                    }
                    groups.push({ coordUuid, members });
                }
                for (const gr of groups) for (const m of gr.members) {
                    if (!this.P[m.ip]) continue;
                    this.P[m.ip].uuid = m.uuid; this.P[m.ip].coordIp = this.uuidIp[gr.coordUuid] || m.ip;
                    await this.put(this.dp(m.ip, 'zone_name'), m.name);
                }
                for (const gr of groups) for (const m of gr.members) {
                    if (!this.P[m.ip]) continue;
                    const list = this.P[m.ip].coordIp === m.ip ? gr.members : [m];
                    await this.put(this.dp(m.ip, 'coordinator'), idOf(this.P[m.ip].coordIp));
                    await this.put(this.dp(m.ip, 'members'), list.map(x => (this.players.find(p => p.ip === x.ip) || {}).name || x.name).join(','));
                    await this.put(this.dp(m.ip, 'membersChannels'), list.map(x => idOf(x.ip)).join(','));
                }
                this.gruppenWechsel();
                return;
            } catch (e) { /* nächsten versuchen */ }
        }
    }
    gruppenWechsel() {
        for (const p of this.players) {
            const jetzt = this.coordOf(p.ip), vorher = this.alterLeiter[p.ip];
            this.alterLeiter[p.ip] = jetzt;
            if (vorher === undefined || vorher === jetzt) continue;
            if (jetzt !== p.ip) this.angleichen(p.ip, jetzt).catch(e => this.log('Angleichen: ' + e.message, 'warn'));
            else if (vorher !== p.ip) this.nachTrennen(p.ip).catch(e => this.log('Nach Trennen: ' + e.message, 'warn'));
        }
    }
    async angleichen(ip, leiter) {
        const v = +tag(await this.soap(leiter, 'RenderingControl', 'GetVolume', { Channel: 'Master' }), 'CurrentVolume');
        if (isNaN(v)) return;
        await this.soap(ip, 'RenderingControl', 'SetVolume', { Channel: 'Master', DesiredVolume: v });
        this.log(`${this.nameOf(ip)} zur Gruppe von ${this.nameOf(leiter)} – Lautstärke ${this.probe ? 'würde angeglichen' : 'angeglichen'} auf ${v}`);
        const p = this.players.find(x => x.ip === ip); if (p && p.alexa) this.nachher(() => this.alexa(p.alexa, v), 2000 * this.takt);
    }
    async nachTrennen(ip) {
        await this.warte(1500);
        const ts = tag(await this.soap(ip, 'AVTransport', 'GetTransportInfo'), 'CurrentTransportState');
        const an = ts === 'PLAYING' || ts === 'TRANSITIONING';
        this.spielt[ip] = an;
        if (!an) await this.lautstaerkeRegel(ip, false);
    }

    // ---------- Favoriten ----------
    async ladeFavoriten() {
        for (const p of this.players) {
            try {
                const r = await this.soap(p.ip, 'ContentDirectory', 'Browse', { ObjectID: 'FV:2', BrowseFlag: 'BrowseDirectChildren', Filter: 'dc:title,res,r:resMD,upnp:albumArtURI', StartingIndex: 0, RequestedCount: 100, SortCriteria: '' });
                const didl = unesc(tag(r, 'Result')), list = []; const re = /<item\s[^>]*>([\s\S]*?)<\/item>/g; let m;
                while ((m = re.exec(didl))) {
                    const title = unesc(tag(m[1], 'title')), uri = unesc(tag(m[1], 'res')), meta = unesc(tag(m[1], 'resMD'));
                    let art = unesc(tag(m[1], 'albumArtURI')); if (art.startsWith('/')) art = `http://${p.ip}:${this.port}${art}`;
                    const nr = +((/id="FV:2\/(\d+)"/.exec(m[0]) || [])[1] || 0);
                    if (title && !this.ausblenden.includes(title.toLowerCase())) list.push({ title, uri, meta, art, nr });
                }
                const neueste = {};
                list.forEach(f => { const k = f.title.toLowerCase(); if (!neueste[k] || f.nr > neueste[k].nr) neueste[k] = f; });
                const doppelt = list.filter(f => neueste[f.title.toLowerCase()] !== f);
                if (doppelt.length && JSON.stringify(doppelt.map(f => f.nr)) !== this.doppelt) {
                    this.doppelt = JSON.stringify(doppelt.map(f => f.nr));
                    this.log(`doppelte Favoriten ausgeblendet (älterer Eintrag): ${doppelt.map(f => `"${f.title}"`).join(', ')}`);
                }
                this.favorites = list.filter(f => neueste[f.title.toLowerCase()] === f);
                const arr = JSON.stringify(this.favorites.map(f => f.title));
                for (const x of this.players) await this.put(this.dp(x.ip, 'favorites_list_array'), arr);
                return;
            } catch (e) { /* nächsten versuchen */ }
        }
    }
    async uuidVon(ip) { await this.topologie(); return (this.P[ip] && this.P[ip].uuid) || ''; }
    async spieleFavorit(ip, titel, abspielen) {
        const f = this.favorites.find(x => x.title === titel) || this.favorites.find(x => x.title.toLowerCase() === String(titel).toLowerCase());
        if (!f) return this.log(`Favorit "${titel}" nicht gefunden (bekannt: ${this.favorites.map(x => x.title).join(', ')})`, 'warn');
        const c = this.coordOf(ip), cu = (this.P[c] && this.P[c].uuid) || await this.uuidVon(c);
        if (!abspielen) { try { const ts = tag(await this.soap(c, 'AVTransport', 'GetTransportInfo'), 'CurrentTransportState'); if (ts === 'PLAYING' || ts === 'TRANSITIONING') await this.soap(c, 'AVTransport', 'Stop'); } catch (e) { /* egal */ } }
        const alsListe = async () => {
            await this.soap(c, 'AVTransport', 'RemoveAllTracksFromQueue');
            await this.soap(c, 'AVTransport', 'AddURIToQueue', { EnqueuedURI: f.uri, EnqueuedURIMetaData: f.meta, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 });
            await this.soap(c, 'AVTransport', 'SetAVTransportURI', { CurrentURI: `x-rincon-queue:${cu}#0`, CurrentURIMetaData: '' });
        };
        const direkt = () => this.soap(c, 'AVTransport', 'SetAVTransportURI', { CurrentURI: f.uri, CurrentURIMetaData: f.meta });
        const istListe = /^(x-rincon-cpcontainer:|x-rincon-playlist:|file:|x-sonos-spotify:spotify%3aplaylist|x-sonos-spotify:spotify:playlist)/i.test(f.uri) || /object\.container/.test(f.meta);
        try { await (istListe ? alsListe() : direkt()); }
        catch (e1) {
            try { await (istListe ? direkt() : alsListe()); }
            catch (e2) { throw new Error(`Favorit "${f.title}" lässt sich nicht laden (${e1.message} / ${e2.message})`); }
        }
        this.geladen[c] = f.title;
        for (const p of this.players.filter(p => this.coordOf(p.ip) === c)) await this.put(this.dp(p.ip, 'favorite_loaded'), f.title);
        if (abspielen) await this.soap(c, 'AVTransport', 'Play', { Speed: 1 });
        if (!this.probe) this.log(`Favorit "${f.title}" ${abspielen ? 'spielt' : 'geladen – Start mit Play'} auf ${this.nameOf(c)}`);
    }

    // ---------- Abfrage ----------
    async leseGruppe(c) {
        const [ti, pi, mi] = await Promise.all([this.soap(c, 'AVTransport', 'GetTransportInfo'), this.soap(c, 'AVTransport', 'GetPositionInfo'), this.soap(c, 'AVTransport', 'GetMediaInfo')]);
        let gv = null; try { gv = +tag(await this.soap(c, 'GroupRenderingControl', 'GetGroupVolume'), 'CurrentVolume'); } catch (e) { /* egal */ }
        const ts = tag(ti, 'CurrentTransportState'), tm = unesc(tag(pi, 'TrackMetaData')), mm = unesc(tag(mi, 'CurrentURIMetaData'));
        const uri = unesc(tag(mi, 'CurrentURI')), turi = unesc(tag(pi, 'TrackURI')), radio = RADIO.test(uri) || RADIO.test(turi);
        let titel = unesc(tag(tm, 'title')), artist = unesc(tag(tm, 'creator')), album = unesc(tag(tm, 'album'));
        const stream = unesc(tag(tm, 'streamContent'));
        let station = radio ? unesc(tag(mm, 'title')) : '';
        if (/^x-|^http|^aac:/i.test(titel) || (station && titel === station)) titel = '';
        if (radio && stream && !/^ZPSTR_/.test(stream)) {
            const parts = stream.split(' - ');
            if (parts.length >= 2 && !artist) { artist = parts.shift().trim(); titel = parts.join(' - ').trim(); } else if (!titel) titel = stream;
        }
        if (/^x-rincon-stream:|^x-sonos-htastream:/.test(uri)) titel = titel || (uri.includes('htastream') ? 'TV' : 'Line-In');
        const abs = u => (u && u.startsWith('/')) ? `http://${c}:${this.port}${u}` : u;
        let cover = abs(unesc(tag(tm, 'albumArtURI'))) || abs(unesc(tag(mm, 'albumArtURI')));
        if (!cover) { const basis = x => String(x || '').split('?')[0]; const f = this.favorites.find(x => x.art && (basis(x.uri) === basis(uri) || (station && x.title === station))); if (f) cover = f.art; }
        const laeuft = ts === 'PLAYING' || ts === 'TRANSITIONING', l = this.letzte[c];
        if (!laeuft && l && l.uri === uri) {
            if (!cover) cover = l.cover;
            if (!titel && !artist) { titel = l.titel; artist = l.artist; album = album || l.album; }
            if (!station) station = l.station;
        }
        if (uri) this.letzte[c] = { uri, cover, titel, artist, album, station };
        return { state: laeuft ? 'play' : ts === 'PAUSED_PLAYBACK' ? 'pause' : 'stop', transitioning: ts === 'TRANSITIONING', titel, artist, album, station, cover, radio, uri,
            dur: secs(tag(pi, 'TrackDuration')), el: secs(tag(pi, 'RelTime')), gv };
    }
    async poll() {
        if (this.pollBusy) return; this.pollBusy = true;
        try {
            const gruppen = {};
            for (const c of [...new Set(this.players.map(p => this.coordOf(p.ip)))]) { try { gruppen[c] = await this.leseGruppe(c); } catch (e) { gruppen[c] = null; } }
            for (const p of this.players) {
                const me = this.P[p.ip], g = gruppen[this.coordOf(p.ip)];
                let vol = null, mute = null;
                try {
                    vol = +tag(await this.soap(p.ip, 'RenderingControl', 'GetVolume', { Channel: 'Master' }), 'CurrentVolume');
                    mute = tag(await this.soap(p.ip, 'RenderingControl', 'GetMute', { Channel: 'Master' }), 'CurrentMute') === '1';
                    me.fails = 0; me.failSeit = 0;
                } catch (e) { me.fails++; if (!me.failSeit) me.failSeit = Date.now(); }
                const alive = !(me.fails >= 3 && Date.now() - me.failSeit > this.offlineSek * 1000);
                if (this.val(this.dp(p.ip, 'alive')) !== alive) this.log(`${p.name} (${p.ip}) ${alive ? 'erreichbar' : 'nicht erreichbar – IP geändert oder offline?'}`, alive ? 'info' : 'warn');
                const D = k => this.dp(p.ip, k);
                await this.put(D('alive'), alive);
                if (vol !== null && !isNaN(vol)) await this.put(D('volume'), vol);
                if (mute !== null) await this.put(D('muted'), mute);
                if (!g) continue;
                if (!g.transitioning) { await this.put(D('state'), g.state); await this.put(D('state_simple'), g.state === 'play'); }
                await this.put(D('current_title'), g.titel); await this.put(D('current_artist'), g.artist); await this.put(D('current_album'), g.album);
                await this.put(D('current_station'), g.station); await this.put(D('current_cover'), g.cover); await this.put(D('current_duration'), g.dur);
                await this.put(D('current_elapsed'), g.el); await this.put(D('current_type'), g.radio ? 1 : 0);
                const basis = x => String(x || '').split('?')[0], fav = this.favorites.find(x => basis(x.uri) === basis(g.uri)), cc = this.coordOf(p.ip);
                if (fav) this.geladen[cc] = fav.title; else if (!/^x-rincon-queue:/.test(g.uri || '')) delete this.geladen[cc];
                await this.put(D('favorite_loaded'), this.geladen[cc] || '');
                if (g.gv !== null && !isNaN(g.gv)) await this.put(D('group_volume'), g.gv);
                else if (vol !== null && cc === p.ip) await this.put(D('group_volume'), vol);
            }
            await this.knopfUndAnzeige();
        } finally { this.pollBusy = false; }
    }
    pollSoon(ms) { this.nachher(() => this.topologie().then(() => this.poll()).catch(() => {}), (ms || 600) * this.takt); }

    // ---------- Knopf, Anzeige, Lautstärke-Regel ----------
    async knopfUndAnzeige() {
        const K = this.knopfIp, sp = this.val(this.dp(K, 'state_simple')) === true, vorher = this.val(`${this.K}.Ein/Aus`) === true;
        await this.put(`${this.K}.Ein/Aus`, sp);
        if (sp) {
            if (this.leereTimer) { clearTimeout(this.leereTimer); this.leereTimer = null; }
            await this.put(`${this.K}.current_artist`, this.val(this.dp(K, 'current_artist')) || '');
            const typ = this.val(this.dp(K, 'current_type')), t = this.val(this.dp(K, 'current_title')), st = this.val(this.dp(K, 'current_station'));
            await this.put(`${this.K}.current_title`, (typ === 1 && st) ? (t ? `${st}: ${t}` : st) : (t || st || ''));
        } else if (vorher && !this.leereTimer) {
            this.leereTimer = this.nachher(() => { this.put(`${this.K}.current_artist`, ''); this.put(`${this.K}.current_title`, ''); this.leereTimer = null; }, 3000 * this.takt);
        }
        for (const p of this.players) {
            if (this.coordOf(p.ip) !== p.ip) { this.spielt[p.ip] = null; continue; }
            const an = this.val(this.dp(p.ip, 'state_simple')) === true;
            if (this.spielt[p.ip] == null) this.spielt[p.ip] = an;
            else if (an && an !== this.spielt[p.ip]) { this.stoppPruef = this.stoppPruef || {}; clearTimeout(this.stoppPruef[p.ip]); this.stoppPruef[p.ip] = null; this.lautstaerkeRegel(p.ip, true).catch(e => this.log('Lautstärke: ' + e.message, 'warn')); }
            else if (!an && this.spielt[p.ip] === true) {
                // beim Laden eines Senders/Favoriten steht die Box kurz auf „gestoppt“ → erst nach 8 s ohne Wiedergabe als Stopp werten
                this.stoppPruef = this.stoppPruef || {};
                if (!this.stoppPruef[p.ip]) this.stoppPruef[p.ip] = this.nachher(() => { this.stoppPruef[p.ip] = null;
                    if (this.coordOf(p.ip) === p.ip && this.val(this.dp(p.ip, 'state_simple')) !== true && this.spielt[p.ip] === true) this.lautstaerkeRegel(p.ip, false).catch(e => this.log('Lautstärke: ' + e.message, 'warn')); }, 8000 * this.takt);
            }
        }
    }
    async lautstaerkeRegel(ip, an) {
        this.spielt[ip] = an;
        const v = an ? this.volAn : this.volAus;
        try { await this.topologie(); } catch (e) { /* egal */ }
        const mitglieder = this.players.filter(p => this.coordOf(p.ip) === ip);
        this.log(`${this.nameOf(ip)} ${an ? 'startet' : 'gestoppt'} – Lautstärke ${this.probe ? 'würde auf' : 'auf'} ${v} (${mitglieder.map(p => p.name).join(' + ')})`);
        for (const m of mitglieder) {
            try { await this.soap(m.ip, 'RenderingControl', 'SetVolume', { Channel: 'Master', DesiredVolume: v }); if (!this.probe) await this.put(this.dp(m.ip, 'volume'), v); }
            catch (e) { this.log(`Lautstärke ${m.name}: ${e.message}`, 'warn'); }
        }
        const alexas = mitglieder.map(p => p.alexa).filter(Boolean);
        // eine noch ausstehende Alexa-Lautstärke (z. B. 30 vom vermeintlichen Stopp) verwerfen – sonst überschreibt sie die neue
        this.alexaTimer = this.alexaTimer || {}; clearTimeout(this.alexaTimer[ip]);
        this.alexaTimer[ip] = this.nachher(() => { this.alexaTimer[ip] = null; alexas.forEach(id => this.alexa(id, v)); }, 2000 * this.takt);
    }
    /** Aus/Stopp übers Dashboard: sicher ein echtes Ausschalten → Lautstärke sofort auf den Stopp-Wert (ohne die 8 s Wartezeit) */
    async sofortAus(c) {
        if (!this.P[c] || this.spielt[c] !== true) return;
        this.stoppPruef = this.stoppPruef || {}; clearTimeout(this.stoppPruef[c]); this.stoppPruef[c] = null;
        try { await this.lautstaerkeRegel(c, false); } catch (e) { this.log('Lautstärke beim Ausschalten: ' + e.message, 'warn'); }
    }
    async vorStart(ip) {
        const c = this.coordOf(ip);
        if (!this.P[c]) return;
        // Nicht nur auf den Merker verlassen: nach Start/Stopp per Alexa kann er falsch stehen → die Box direkt fragen
        let laeuft = this.spielt[c] === true;
        try { const ts = tag(await this.soap(c, 'AVTransport', 'GetTransportInfo'), 'CurrentTransportState'); if (ts) laeuft = ts === 'PLAYING' || ts === 'TRANSITIONING'; } catch (e) { /* Merker nehmen */ }
        if (laeuft) return;
        try { await this.lautstaerkeRegel(c, true); } catch (e) { this.log('Lautstärke vor Start: ' + e.message, 'warn'); return; }
        // Alexa bzw. die Box setzen nach dem Start teils ihre alte Lautstärke wieder durch → nach 6 s nachsehen und einmal nachstellen
        if (this.probe) return;
        this.nachher(async () => {
            for (const m of this.players.filter(p => this.coordOf(p.ip) === c)) {
                try {
                    const v = parseInt(tag(await this.soap(m.ip, 'RenderingControl', 'GetVolume', { Channel: 'Master' }), 'CurrentVolume'), 10);
                    if (isFinite(v) && v !== this.volAn) {
                        this.log(`${m.name}: nach dem Start Lautstärke ${v} statt ${this.volAn} – stelle nochmal ein`);
                        await this.soap(m.ip, 'RenderingControl', 'SetVolume', { Channel: 'Master', DesiredVolume: this.volAn }); await this.put(this.dp(m.ip, 'volume'), this.volAn);
                    }
                } catch (e) { /* egal */ }
            }
        }, 6000 * this.takt);
    }
    async schnellCheck() {
        if (this.schnellBusy) return; this.schnellBusy = true;
        try {
            for (const p of this.players) {
                if (this.coordOf(p.ip) !== p.ip || this.spielt[p.ip] !== false) continue;
                try {
                    const ts = tag(await this.soap(p.ip, 'AVTransport', 'GetTransportInfo'), 'CurrentTransportState');
                    if (ts !== 'PLAYING' && ts !== 'TRANSITIONING') continue;
                    await this.topologie();
                    if (this.coordOf(p.ip) === p.ip && this.spielt[p.ip] === false) { await this.lautstaerkeRegel(p.ip, true); this.pollSoon(200); }
                } catch (e) { /* egal */ }
            }
        } finally { this.schnellBusy = false; }
    }
    async befehl(ip, key, val) {
        const c = this.coordOf(ip);
        switch (key) {
            case 'play': if (val) { await this.vorStart(ip); await this.soap(c, 'AVTransport', 'Play', { Speed: 1 }); } break;
            case 'pause': if (val) { try { await this.soap(c, 'AVTransport', 'Pause'); } catch (e) { await this.soap(c, 'AVTransport', 'Stop'); } await this.sofortAus(c); } break;
            case 'stop': if (val) { await this.soap(c, 'AVTransport', 'Stop'); await this.sofortAus(c); } break;
            case 'next': if (val) await this.soap(c, 'AVTransport', 'Next'); break;
            case 'prev': if (val) await this.soap(c, 'AVTransport', 'Previous'); break;
            case 'volume': await this.soap(ip, 'RenderingControl', 'SetVolume', { Channel: 'Master', DesiredVolume: Math.max(0, Math.min(100, Math.round(+val))) }); break;
            case 'group_volume':
                try { await this.soap(c, 'GroupRenderingControl', 'SnapshotGroupVolume'); } catch (e) { /* egal */ }
                await this.soap(c, 'GroupRenderingControl', 'SetGroupVolume', { DesiredVolume: Math.max(0, Math.min(100, Math.round(+val))) }); break;
            case 'muted': await this.soap(ip, 'RenderingControl', 'SetMute', { Channel: 'Master', DesiredMute: val ? 1 : 0 }); break;
            case 'favorites_set': if (val) await this.spieleFavorit(ip, String(val), false); break;
            case 'favorites_play': if (val) { await this.vorStart(ip); await this.spieleFavorit(ip, String(val), true); } break;
            case 'add_to_group': {
                const neu = String(val).replace(/_/g, '.'); if (!neu || !this.P[neu]) break;
                const cu = (this.P[c] && this.P[c].uuid) || await this.uuidVon(c);
                this.spielt[neu] = null;
                // Die hinzugenommene Box spielt sofort mit ihrer eigenen Lautstärke mit (nach dem Ausschalten z. B. 30) → vorher angleichen:
                // spielt die Gruppe, auf deren Lautstärke, sonst auf die Start-Lautstärke
                if (!this.probe) { try {
                    let ziel = this.volAn;
                    const ts = tag(await this.soap(c, 'AVTransport', 'GetTransportInfo'), 'CurrentTransportState');
                    if (ts === 'PLAYING' || ts === 'TRANSITIONING') { const gv = parseInt(tag(await this.soap(c, 'RenderingControl', 'GetVolume', { Channel: 'Master' }), 'CurrentVolume'), 10); if (isFinite(gv)) ziel = gv; }
                    await this.soap(neu, 'RenderingControl', 'SetVolume', { Channel: 'Master', DesiredVolume: ziel }); await this.put(this.dp(neu, 'volume'), ziel);
                } catch (e) { /* egal */ } }
                await this.soap(neu, 'AVTransport', 'SetAVTransportURI', { CurrentURI: `x-rincon:${cu}`, CurrentURIMetaData: '' });
                if (!this.probe) this.log(`${this.P[neu].name} zur Gruppe von ${this.nameOf(c)} hinzugefügt`);
                break;
            }
            case 'remove_from_group': {
                const weg = String(val).replace(/_/g, '.'); if (!weg) break;
                await this.soap(weg, 'AVTransport', 'BecomeCoordinatorOfStandaloneGroup');
                if (!this.probe) this.log(`${this.nameOf(weg)} aus der Gruppe genommen`);
                break;
            }
        }
    }

    async start() {
        if (!this.players.length) { this.log('keine Lautsprecher eingetragen', 'error'); return false; }
        await this.abo(this.B + '.*'); await this.abo(this.K + '.*');
        if (this.probe) { await this.abo(this.liveB + '.*'); await this.abo(this.liveK + '.*'); }
        for (const p of this.players) {
            for (const [k, [t, d, r]] of Object.entries(READ)) await this.a.setForeignObjectNotExistsAsync(this.dp(p.ip, k), { type: 'state', common: { name: k, type: t, role: r, read: true, write: false, def: d }, native: {} });
            for (const [k, [t, d, r]] of Object.entries(WRITE)) await this.a.setForeignObjectNotExistsAsync(this.dp(p.ip, k), { type: 'state', common: { name: k, type: t, role: r, read: true, write: true, def: d }, native: {} });
            if (p.alexa) await this.abo(p.alexa);
        }
        for (const k of ['Ein/Aus', 'current_artist', 'current_title']) await this.a.setForeignObjectNotExistsAsync(`${this.K}.${k}`, { type: 'state', common: { name: k, type: k === 'Ein/Aus' ? 'mixed' : 'string', role: k === 'Ein/Aus' ? 'switch' : 'text', read: true, write: true }, native: {} });
        // Befehle aus Dashboard/Scripts – immer an den gewohnten Datenpunkten
        for (const p of this.players) for (const key of Object.keys(WRITE)) {
            const id = this.liveDp(p.ip, key);
            this.on(id, async o => {
                if (o.state.ack) return;
                try { await this.befehl(p.ip, key, o.state.val); } catch (e) { this.log(`${key} auf ${p.name}: ${e.message}`, 'warn'); }
                if (!this.probe) {
                    if (['play', 'pause', 'stop', 'next', 'prev'].includes(key)) await this.setze(id, false);
                    if (['favorites_set', 'favorites_play', 'add_to_group', 'remove_from_group'].includes(key)) await this.setze(id, '');
                }
                this.pollSoon(key.includes('group') ? 1500 : 500);
            });
        }
        this.on(`${this.liveK}.Ein/Aus`, async o => {
            if (o.state.ack) return;
            const v = o.state.val;
            try {
                if (v === true || v === 'true') await this.befehl(this.knopfIp, 'play', true);
                else if (v === false || v === 'false') { await this.befehl(this.knopfIp, 'stop', true); await this.put(`${this.K}.current_artist`, ''); await this.put(`${this.K}.current_title`, ''); }
                else if (typeof v === 'string' && v) await this.befehl(this.knopfIp, 'favorites_play', v);
            } catch (e) { this.log('Ein/Aus: ' + e.message, 'warn'); }
            this.pollSoon(500);
        });
        await this.topologie(); await this.ladeFavoriten(); await this.poll();
        this.alle(() => this.poll().catch(() => {}), this.pollMs);
        this.alle(() => this.schnellCheck(), 1000 * this.takt);
        this.alle(() => this.topologie().catch(() => {}), this.topoMs);
        this.alle(() => this.ladeFavoriten().catch(() => {}), this.favMs);
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (sendet nichts an die Lautsprecher, schreibt nach ' + this.B + ')' : ''} · ${this.players.map(p => `${p.name} ${this.val(this.dp(p.ip, 'alive')) ? 'erreichbar' : 'NICHT erreichbar'}`).join(', ')} · ${this.favorites.length} Favoriten`);
        return true;
    }
}

/** Einstellungen aus dem Script „Sonos_Direkt“ */
function sonosAusScript(src) {
    const s = n => { const m = new RegExp(`const\\s+${n}\\s*=\\s*'([^']*)'`).exec(src); return m ? m[1] : undefined; };
    const n = {};
    const pl = /const\s+PLAYERS\s*=\s*\[([\s\S]*?)\];/.exec(src);
    const alexa = {}; const al = /const\s+ALEXA_VOL\s*=\s*\{([\s\S]*?)\};/.exec(src);
    if (al) for (const m of al[1].matchAll(/'([\d.]+)'\s*:\s*'([^']+)'/g)) alexa[m[1]] = m[2];
    if (pl) n.sonosPlayer = [...pl[1].matchAll(/ip:\s*'([\d.]+)'\s*,\s*name:\s*'([^']*)'/g)].map(m => ({ ip: m[1], name: m[2], alexa: alexa[m[1]] || '' }));
    const b = s('BASE'); if (b) n.sonosPrefix = b;
    const k = s('KNOPF_IP'); if (k) n.sonosKnopfIp = k;
    const kd = s('DP_KNOPF'); if (kd) n.sonosKnopfPrefix = kd.replace(/\.Ein\/Aus$/, '');
    const v = /const\s+VOL_AN\s*=\s*(\d+)\s*,\s*VOL_AUS\s*=\s*(\d+)/.exec(src); if (v) { n.sonosVolAn = +v[1]; n.sonosVolAus = +v[2]; }
    const pm = /const\s+POLL_MS\s*=\s*(\d+)/.exec(src); if (pm) n.sonosPollMs = +pm[1];
    const of = /const\s+OFFLINE_SEK\s*=\s*(\d+)/.exec(src); if (of) n.sonosOfflineSek = +of[1];
    const fa = /const\s+FAVORITEN_AUSBLENDEN\s*=\s*\[([^\]]*)\]/.exec(src); if (fa) n.sonosAusblenden = (fa[1].match(/'([^']*)'/g) || []).map(x => x.slice(1, -1)).join(', ');
    return n;
}
module.exports = { Sonos, sonosAusScript };
