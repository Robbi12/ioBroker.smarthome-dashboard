'use strict';
/*
 * TV-Programm – Schritt 4a (vorher Script „TV_Programm“)
 * Holt das Programm der Lieblingssender (XMLTV, Ersatz RSS) und schreibt es als JSON:
 *   <ziel>.Programm           { ts, quelle, sender: [ { name, sendungen: [ { s, e, t, i, d?, b? } ] } ] }
 *   <ziel>.Jetzt_Hauptsender  Titel der laufenden Sendung auf dem Hauptsender
 * Probebetrieb: schreibt nach smarthome-dashboard.<inst>.tv.* statt nach dem Ziel.
 */
const https = require('https'), http = require('http'), zlib = require('zlib');
const { Basis, zahl } = require('./basis');

// Reihenfolge wie die Senderliste von MagentaTV (Bayern), Schreibweisen für die verschiedenen Quellen
const STANDARD_SENDER = [
    { name: 'Das Erste', alias: 'ARD, Das Erste, Das Erste HD, DasErste' },
    { name: 'ZDF', alias: 'ZDF, ZDF HD' },
    { name: 'BR', alias: 'BR, BR Fernsehen, Bayerisches Fernsehen, BR Süd, BR Nord, BR Fernsehen Süd' },
    { name: 'RTL', alias: 'RTL, RTL HD, RTL Television' },
    { name: 'SAT.1', alias: 'SAT.1, Sat.1, SAT1, Sat1' },
    { name: 'ProSieben', alias: 'ProSieben, Pro7, Pro Sieben' },
    { name: 'VOX', alias: 'VOX' },
    { name: 'kabel eins', alias: 'kabel eins, Kabel Eins, kabel1, Kabel 1, kabeleins' },
    { name: 'RTLZWEI', alias: 'RTLZWEI, RTL ZWEI, RTL2, RTL 2, RTLII' },
    { name: 'Super RTL', alias: 'Super RTL, SUPER RTL, SuperRTL, RTL Super, Toggo' },
    { name: 'KiKA', alias: 'KiKA, KIKA, Kinderkanal, KiKA von ARD und ZDF' },
    { name: 'Nick / Comedy Central', alias: 'Nickelodeon, Nick, Comedy Central, Nick Comedy Central, Comedy Central Nick' },
    { name: '3sat', alias: '3sat, 3 Sat, 3SAT, Dreisat' },
    { name: 'WELT', alias: 'WELT, Welt, WeltN24, N24, Welt TV' },
    { name: 'ntv', alias: 'ntv, n-tv, n tv, NTV' },
    { name: 'phoenix', alias: 'phoenix, Phoenix, PHOENIX' },
];
const RSS = {
    tvspielfilm: ['https://www.tvspielfilm.de/tv-programm/rss/jetzt.xml', 'https://www.tvspielfilm.de/tv-programm/rss/heute2015.xml', 'https://www.tvspielfilm.de/tv-programm/rss/heute2200.xml'],
    rtv: ['https://www.rtv.de/rss/jetzt.xml', 'https://www.rtv.de/rss/2015.xml', 'https://www.rtv.de/rss/2200.xml'],
};
const ent = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const tag = (x, t) => { const m = new RegExp('<' + t + '[^>]*>([\\s\\S]*?)</' + t + '>', 'i').exec(x); return m ? ent(m[1]) : ''; };
const norm = s => String(s || '').toLowerCase().replace(/\.de$/, '').replace(/\bhd\b/g, '').replace(/[^a-z0-9äöü]/g, '');
const xmlZeit = s => {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(s || ''); if (!m) return null;
    let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (m[7]) { const z = +m[7].slice(0, 3), mi = +m[7].slice(3); t -= (z * 60 + Math.sign(z || 1) * mi) * 60000; }
    return t;
};

class TvProgramm extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'TV-Programm');
        this.probe = cfg.tvProbe !== false;
        this.Z = this.probe ? `${adapter.namespace}.tv` : (cfg.tvZiel || '0_userdata.0.TV').replace(/\.$/, '');
        const sender = (cfg.tvSender && cfg.tvSender.length ? cfg.tvSender : STANDARD_SENDER).filter(s => s && s.name);
        this.sender = sender.map(s => ({ name: String(s.name).trim(), al: String(s.alias || s.name).split(',').map(norm).concat(norm(s.name)).filter(Boolean) }));
        this.haupt = cfg.tvHauptsender || (this.sender[0] && this.sender[0].name) || '';
        this.url = cfg.tvXmltvUrl || 'https://iptv-epg.org/files/epg-de.xml';
        this.stunden = Math.max(1, zahl(cfg.tvStunden, 6));
        this.rss = cfg._tvRss || RSS;
        this.daten = null; this.quelle0 = ''; this.xmlStand = 0;
    }
    senderVon(txt) { const n = norm(txt); const a = this.sender.find(x => x.al.includes(n)); return a ? a.name : null; }
    oeffnen(url, umleitungen = 0) {
        return new Promise((ok, fehler) => {
            const mod = url.startsWith('https') ? https : http;
            const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (ioBroker TV-Programm)', 'Accept-Encoding': 'gzip' }, timeout: 30000 }, res => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && umleitungen < 3) {
                    res.resume(); return ok(this.oeffnen(new URL(res.headers.location, url).toString(), umleitungen + 1));
                }
                if (res.statusCode !== 200) { res.resume(); return fehler(new Error('HTTP ' + res.statusCode)); }
                const gz = res.headers['content-encoding'] === 'gzip' || /\.gz($|\?)/.test(url);
                ok(gz ? res.pipe(zlib.createGunzip()) : res);
            });
            req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
            req.on('error', fehler);
        });
    }
    async holenText(url) {
        const st = await this.oeffnen(url);
        return new Promise((ok, fehler) => { let d = ''; st.setEncoding('utf8'); st.on('data', c => d += c); st.on('end', () => ok(d)); st.on('error', fehler); });
    }
    async ladenXmltv() {
        const st = await this.oeffnen(this.url);
        const kanal = {}, liste = {}; this.sender.forEach(s => liste[s.name] = []);
        const von = Date.now() - 4 * 3600e3, bis = Date.now() + 30 * 3600e3;
        let puffer = '';
        const verarbeiten = ende => {
            let m; const re = /<channel\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/channel>|<programme\b([^>]*)>([\s\S]*?)<\/programme>/g; let zuletzt = 0;
            while ((m = re.exec(puffer))) {
                zuletzt = re.lastIndex;
                if (m[1]) {
                    const id = m[1], namen = (m[2].match(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g) || []).map(ent);
                    const n = this.senderVon(id) || namen.map(x => this.senderVon(x)).find(Boolean);
                    if (n && !Object.values(kanal).includes(n)) kanal[id] = n;
                    continue;
                }
                const at = m[3], ch = (/channel="([^"]+)"/.exec(at) || [])[1], name = kanal[ch]; if (!name) continue;
                const s = xmlZeit((/start="([^"]+)"/.exec(at) || [])[1]), e = xmlZeit((/stop="([^"]+)"/.exec(at) || [])[1]);
                if (!s || (e || s) < von || s > bis) continue;
                const t = tag(m[4], 'title'); if (!t) continue;
                const sub = tag(m[4], 'sub-title'), desc = tag(m[4], 'desc');
                const bild = (/<icon\b[^>]*\bsrc="([^"]+)"/.exec(m[4]) || /<image[^>]*>([^<]+)<\/image>/.exec(m[4]) || [])[1];
                const x = { s, e: e || null, t, i: (sub || desc).slice(0, 140) };
                if (desc && desc !== x.i) x.d = desc.slice(0, 450);
                if (bild && /^https?:\/\//.test(bild.trim())) x.b = ent(bild.trim()).replace(/^http:/, 'https:');
                liste[name].push(x);
            }
            puffer = ende ? '' : puffer.slice(zuletzt);
            if (puffer.length > 2e6) puffer = puffer.slice(-200000);
        };
        await new Promise((ok, fehler) => {
            st.setEncoding('utf8');
            st.on('data', c => { puffer += c; if (puffer.length > 256000) verarbeiten(false); });
            st.on('end', () => { verarbeiten(true); ok(); });
            st.on('error', fehler);
        });
        const sender = this.sender.map(s => {
            const l = liste[s.name].sort((a, b) => a.s - b.s);
            l.forEach((x, i) => { if (!x.e) x.e = l[i + 1] ? l[i + 1].s : x.s + 3600e3; });
            return { name: s.name, sendungen: l };
        });
        if (!sender.some(s => s.sendungen.length)) throw new Error('keine passenden Sender in der XMLTV-Datei');
        return sender;
    }
    zerlegenRss(xml) {
        return (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []).map(it => {
            const t = tag(it, 'title'), info = tag(it, 'description').slice(0, 140);
            let m = /^(\d{1,2}[:.]\d{2})\s*\|\s*([^|]+?)\s*\|\s*(.+)$/.exec(t);
            if (m) return { zeit: m[1].replace('.', ':'), sender: m[2], titel: m[3], info };
            m = /^([^|:]+?)\s*[|:]\s*(\d{1,2}[:.]\d{2})(?:\s*Uhr)?\s*[|:-]?\s*(.+)$/.exec(t);
            if (m) return { zeit: m[2].replace('.', ':'), sender: m[1], titel: m[3], info };
            return null;
        }).filter(Boolean);
    }
    async ladenRss() {
        const heuteUm = hhmm => { const [h, mi] = hhmm.split(':').map(Number), d = new Date(); d.setHours(h, mi, 0, 0); if (d - Date.now() > 12 * 3600e3) d.setDate(d.getDate() - 1); return d.getTime(); };
        for (const q of Object.keys(this.rss)) {
            try {
                const alle = [];
                for (const u of this.rss[q]) alle.push(...this.zerlegenRss(await this.holenText(u)));
                if (!alle.length) throw new Error('leer');
                const sender = this.sender.map(s => {
                    const l = alle.filter(x => this.senderVon(x.sender) === s.name && x.zeit).map(x => ({ s: heuteUm(x.zeit), e: null, t: x.titel, i: x.info }))
                        .sort((a, b) => a.s - b.s).filter((x, i, a) => !i || x.s !== a[i - 1].s);
                    l.forEach((x, i) => x.e = l[i + 1] ? l[i + 1].s : x.s + 105 * 60000);
                    return { name: s.name, sendungen: l };
                });
                return { sender, quelle: q };
            } catch (e) { this.log(`${q} nicht abrufbar – ${e.message}`); }
        }
        throw new Error('keine Quelle erreichbar');
    }
    async schreiben() {
        if (!this.daten) return;
        const jetzt = Date.now();
        this.daten.sender.forEach(s => s.sendungen = s.sendungen.filter(x => x.e > jetzt - 3600e3));
        await this.setze(this.Z + '.Programm', JSON.stringify(this.daten), { type: 'string', role: 'json', name: 'TV-Programm (JSON)' });
        const h = this.daten.sender.find(s => s.name === this.haupt), cur = h && h.sendungen.find(x => x.s <= jetzt && x.e > jetzt);
        await this.setze(this.Z + '.Jetzt_Hauptsender', cur ? cur.t : '', { type: 'string', role: 'text', name: 'Jetzt auf dem Hauptsender' });
    }
    async holen() {
        let sender = null, quelle = '';
        try { sender = await this.ladenXmltv(); quelle = 'xmltv'; this.xmlStand = Date.now(); }
        catch (e) { this.log('XMLTV nicht abrufbar – ' + e.message + ' → nehme RSS'); }
        if (!sender) { const r = await this.ladenRss(); sender = r.sender; quelle = r.quelle; }
        this.daten = { ts: Date.now(), quelle, sender };
        await this.schreiben();
        if (quelle !== this.quelle0) {
            const gef = sender.filter(s => s.sendungen.length);
            this.log(`Daten von ${quelle} – ${gef.length} von ${this.sender.length} Sendern, ${sender.reduce((a, s) => a + s.sendungen.length, 0)} Sendungen` +
                (gef.length < this.sender.length ? ` (fehlend: ${sender.filter(s => !s.sendungen.length).map(s => s.name).join(', ')})` : '') +
                (quelle === 'xmltv' ? `, davon mit Bild: ${sender.reduce((a, s) => a + s.sendungen.filter(x => x.b).length, 0)}` : ''));
            this.quelle0 = quelle;
        }
    }
    takt() {
        const alt = Date.now() - this.xmlStand;
        if (!this.daten || (this.quelle0 === 'xmltv' ? alt > this.stunden * 3600e3 : new Date().getMinutes() % 10 < 5)) this.holen().catch(e => this.log(e.message, 'warn'));
        else this.schreiben();
    }
    async start() {
        await this.abo(this.Z + '.*');
        this.nachher(() => this.holen().catch(e => this.log(e.message, 'warn')), 3000);
        this.alle(() => this.takt(), 5 * 60000);
        this.log(`gestartet${this.probe ? ' im PROBEBETRIEB (schreibt nach ' + this.Z + ')' : ' – schreibt nach ' + this.Z} · ${this.sender.map(s => s.name).join(', ')} · Hauptsender ${this.haupt}`);
        return true;
    }
}

/** Einstellungen aus dem Script „TV_Programm“ */
function tvAusScript(src) {
    const n = {};
    const m = /const\s+SENDER\s*=\s*\[([\s\S]*?)\];/.exec(src);
    if (m) n.tvSender = [...m[1].matchAll(/name:\s*'([^']+)'\s*,\s*alias:\s*\[([^\]]*)\]/g)].map(x => ({ name: x[1], alias: (x[2].match(/'([^']*)'/g) || []).map(s => s.slice(1, -1)).join(', ') }));
    const h = /const\s+HAUPTSENDER\s*=\s*'([^']+)'/.exec(src); if (h) n.tvHauptsender = h[1];
    const u = /const\s+XMLTV_URL\s*=\s*'([^']+)'/.exec(src); if (u) n.tvXmltvUrl = u[1];
    const s = /const\s+XMLTV_STUNDEN\s*=\s*(\d+)/.exec(src); if (s) n.tvStunden = Number(s[1]);
    const d = /const\s+DP\s*=\s*'([^']+)\.Programm'/.exec(src); if (d) n.tvZiel = d[1];
    return n;
}
module.exports = { TvProgramm, tvAusScript, STANDARD_SENDER };
