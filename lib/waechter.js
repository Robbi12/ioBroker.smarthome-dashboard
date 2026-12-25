'use strict';
/**
 * Adapter-Wächter (ersetzt das Script „homekitcontroler_restart“, für beliebig viele Instanzen)
 *  • Instanz länger als X s gelb (info.connection = false) oder rot (alive = false, obwohl eingeschaltet)
 *    → Neustart (aus/an), Nachricht per Pushover/Telegram
 *  • wieder grün nach einem Neustart → leise Entwarnung
 *  • Schutz gegen Neustart-Schleifen: höchstens N Neustarts pro Stunde, danach nur noch eine Meldung
 *  • Übersicht: <Adapter>.waechter.Probleme (Text) und .Anzahl
 */
const { Basis, zahl } = require('./basis');

class Waechter extends Basis {
    constructor(adapter, cfg) {
        super(adapter, 'Adapter-Wächter');
        this.probe = cfg.awProbe !== false;
        const t = zahl(cfg._awTakt, 1);
        this.c = { takt: t, pushover: cfg.awPushover === undefined ? 'pushover.0' : cfg.awPushover, telegram: cfg.awTelegram || '', maxProStd: zahl(cfg.awMaxProStunde, 3), P: `${adapter.namespace}.waechter` };
        this.liste = (Array.isArray(cfg.awInstanzen) ? cfg.awInstanzen : []).filter(x => x && /^[\w-]+\.\d+$/.test(String(x.instanz || '').trim())).map(x => ({
            inst: String(x.instanz).trim(), warten: zahl(x.wartenSek, 60) * 1000 * t, neustart: x.neustart !== false, gelb: x.gelb !== false,
            z: { timer: null, neu: false, starts: [], gemeldet: false, problem: '' } }));
    }
    melden(titel, text, leise) {
        this.log(`${titel}: ${text}`, leise ? 'info' : 'warn');
        if (this.probe) return this.log('Probe: würde melden: ' + text);
        if (this.c.pushover) this.a.sendTo(this.c.pushover, 'send', { message: text, title: 'ioBroker: ' + titel, priority: leise ? -1 : 0 });
        if (this.c.telegram) this.a.sendTo(this.c.telegram, 'send', { text: (leise ? '' : '⚠️ ') + text });
    }
    zustand(x) {
        const sa = 'system.adapter.' + x.inst;
        const an = this.val(sa + '.enabled') !== false, alive = this.val(sa + '.alive'), conn = this.val(x.inst + '.info.connection');
        if (!an) return '';
        if (alive === false) return 'rot (läuft nicht)';
        if (x.gelb && conn === false) return 'gelb (keine Verbindung)';
        return '';
    }
    async pruefen(x) {
        const p = this.zustand(x);
        if (p && !x.z.problem) {
            x.z.problem = p; this.log(`${x.inst} ist ${p} – warte ${Math.round(x.warten / 1000 / this.c.takt)} s`);
            if (x.z.timer) clearTimeout(x.z.timer);
            x.z.timer = this.nachher(() => this.ablauf(x), x.warten);
        } else if (!p && x.z.problem) {
            if (x.z.timer) { clearTimeout(x.z.timer); x.z.timer = null; }
            this.log(`${x.inst} ist wieder grün`);
            if (x.z.neu || x.z.gemeldet) this.melden('Wieder online', `Der Adapter ${x.inst} ist wieder grün und verbunden.`, true);
            x.z.problem = ''; x.z.neu = false; x.z.gemeldet = false;
        }
        await this.uebersicht();
    }
    ablauf(x) {
        x.z.timer = null;
        const p = this.zustand(x); if (!p) return;
        const jetzt = Date.now(); x.z.starts = x.z.starts.filter(t => jetzt - t < 3600e3 * this.c.takt);
        if (!x.neustart) { if (!x.z.gemeldet) { x.z.gemeldet = true; this.melden('Adapter gestört', `Der Adapter ${x.inst} ist seit ${Math.round(x.warten / 1000 / this.c.takt)} s ${p}.`); } return; }
        if (x.z.starts.length >= this.c.maxProStd) {
            if (!x.z.gemeldet) { x.z.gemeldet = true; this.melden('Adapter gestört', `Der Adapter ${x.inst} ist weiter ${p} – schon ${x.z.starts.length} Neustarts in der letzten Stunde, ich starte ihn nicht mehr neu. Bitte nachsehen.`); }
            return;
        }
        x.z.starts.push(jetzt); x.z.neu = true;
        this.melden('Neustart ausgelöst', `Der Adapter ${x.inst} war länger als ${Math.round(x.warten / 1000 / this.c.takt)} s ${p} und wird jetzt neu gestartet.`);
        if (!this.probe) {
            const sa = 'system.adapter.' + x.inst;
            this.a.extendForeignObjectAsync(sa, { common: { enabled: false } }).catch(e => this.log(`${x.inst} nicht ausschaltbar – ${e.message}`, 'warn'));
            this.nachher(() => this.a.extendForeignObjectAsync(sa, { common: { enabled: true } }).catch(e => this.log(`${x.inst} nicht einschaltbar – ${e.message}`, 'warn')), 3000 * this.c.takt);
        }
        // weiter beobachten: ist er nach der Wartezeit noch gestört, gilt das als neuer Ausfall
        x.z.timer = this.nachher(() => this.ablauf(x), x.warten);
    }
    async uebersicht() {
        const p = this.liste.filter(x => x.z.problem);
        await this.setze(this.c.P + '.Probleme', p.map(x => `${x.inst}: ${x.z.problem}`).join(', '), { type: 'string', role: 'text', name: 'Gestörte Adapter' });
        await this.setze(this.c.P + '.Anzahl', p.length, { type: 'number', role: 'value', name: 'Anzahl gestörter Adapter' });
    }
    async start() {
        if (!this.liste.length) { this.log('keine Instanzen eingetragen', 'warn'); return false; }
        for (const x of this.liste) {
            const sa = 'system.adapter.' + x.inst;
            for (const id of [sa + '.alive', sa + '.enabled', x.inst + '.info.connection']) { await this.abo(id); this.on(id, () => this.pruefen(x)); }
            // „enabled“ steht im Objekt, nicht als Zustand – einmal lesen und bei Änderung nachziehen
            const o = await this.a.getForeignObjectAsync(sa).catch(() => null);
            if (!o) this.log(`${x.inst} gibt es nicht`, 'warn');
            else this.cache.set(sa + '.enabled', { val: o.common && o.common.enabled !== false });
        }
        this.alle(async () => { for (const x of this.liste) { const o = await this.a.getForeignObjectAsync('system.adapter.' + x.inst).catch(() => null); if (o) this.cache.set('system.adapter.' + x.inst + '.enabled', { val: o.common && o.common.enabled !== false }); await this.pruefen(x); } }, 30000 * this.c.takt);
        for (const x of this.liste) await this.pruefen(x);
        this.log(`gestartet${this.probe ? ' (Probebetrieb – startet nichts neu, meldet nichts)' : ''}: ${this.liste.map(x => x.inst + (x.neustart ? '' : ' (nur melden)')).join(', ')}`);
        return true;
    }
}

function waechterAusScript(src) {
    const m = (re, d) => { const x = re.exec(src); return x ? x[1] : d; };
    const inst = m(/const instanz\s*=\s*'([^']+)'/, '');
    return { awInstanzen: inst ? [{ instanz: inst, wartenSek: Number(m(/verzoegerungSekunden\s*=\s*(\d+)/, 60)), neustart: true, gelb: true }] : [], awPushover: m(/pushoverInstanz\s*=\s*'([^']+)'/, 'pushover.0') };
}

module.exports = { Waechter, waechterAusScript };
