// Assistant Telegram du Life Planner : Cloudflare Worker (offre gratuite) + un Durable Object qui garde l'état.
// Chaque minute : lecture des changements dans Firebase (la même synchro que l'app), puis envoi des rappels dus.
import { DurableObject } from 'cloudflare:workers';
import type { DayLog, Task } from '../../src/db/types';
import { expandTasks, isClosed } from '../../src/lib/expand';
import { materializeRecord, patchRecord } from '../../src/lib/sync/stamp';
import { mailMatches, parseFrom } from '../../src/lib/mailRules';
import { Firestore, lookupUser, refreshIdToken, type FbEnv, type RemoteDoc } from './firestore';
import { actionPatch, actionReply, planMessages, prefsOf, recapText, windowOf, type Action, type AssistantPrefs } from './plan';
import { closeMessage, sendMessage, tg, webhookSecret, type Button, type TgEnv } from './telegram';
import { localNow } from './time';

export interface Env extends FbEnv, TgEnv {
  ASSISTANT: DurableObjectNamespace<Assistant>;
  /** Origines autorisées à appeler l'API (l'app sur GitHub Pages), séparées par des virgules. */
  ALLOWED_ORIGINS?: string;
  /** Facultatif : identifiant Firebase du seul compte autorisé. Sinon, le premier compte connecté devient le seul autorisé. */
  OWNER_UID?: string;
}

const KEEP_TABLES = new Set(['tasks', 'settings', 'daylogs']);
const ACTIONS: Record<string, Action> = { d: 'done', h: 'hour', t: 'tomorrow' };
const BUTTONS = (n: number): Button[][] => [
  [
    { text: '✅ Fait', callback_data: `d:${n}` },
    { text: '⏳ Dans 1 h', callback_data: `h:${n}` },
    { text: '📆 Demain', callback_data: `t:${n}` },
  ],
];

class HttpError extends Error {
  constructor(
    public status: number,
    msg: string,
  ) {
    super(msg);
  }
}

export class Assistant extends DurableObject<Env> {
  sql: SqlStorage;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS recs (tbl TEXT NOT NULL, id TEXT NOT NULL, date TEXT, end_date TEXT, occ TEXT, series INTEGER, json TEXT NOT NULL, PRIMARY KEY (tbl, id));
      CREATE INDEX IF NOT EXISTS recs_date ON recs (tbl, date);
      CREATE INDEX IF NOT EXISTS recs_occ ON recs (tbl, occ);
      CREATE INDEX IF NOT EXISTS recs_series ON recs (tbl, series);
      CREATE TABLE IF NOT EXISTS sent (n INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE NOT NULL, at INTEGER NOT NULL, task_id TEXT, date TEXT, msg INTEGER, open INTEGER DEFAULT 0, text TEXT);
    `);
  }

  // ---------- petit stockage clé / valeur ----------
  get(k: string): string | null {
    const r = this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    return r ? r.v : null;
  }
  set(k: string, v: string | number | null) {
    if (v === null) this.sql.exec('DELETE FROM kv WHERE k = ?', k);
    else this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v));
  }
  chat(): number | null {
    const c = this.get('chat');
    return c ? Number(c) : null;
  }

  // ---------- Firebase ----------
  fs(): Firestore {
    const uid = this.get('uid');
    if (!uid || !this.get('refresh')) throw new HttpError(409, 'Assistant non connecté à ton compte Life Planner');
    return new Firestore(this.env, uid, async () => {
      const exp = Number(this.get('idexp') || 0);
      const cached = this.get('idtoken');
      if (cached && exp > Date.now() + 120_000) return cached;
      const t = await refreshIdToken(this.env, this.get('refresh')!);
      this.set('idtoken', t.idToken);
      this.set('idexp', t.expiresAt);
      this.set('refresh', t.refreshToken);
      return t.idToken;
    });
  }

  store(doc: RemoteDoc) {
    const id = doc.name.split('/').pop()!.split('__').slice(1).join('__');
    const r = doc.record || {};
    let json: string;
    if (doc.table === 'daylogs') json = JSON.stringify({ id: r.id, date: r.date, essentials: r.essentials, deleted: r.deleted });
    else if (doc.table === 'settings') {
      if (id !== 'telegram') return;
      json = JSON.stringify(r);
    } else json = JSON.stringify(r);
    const occ = r.occurrenceDate || (r.seriesId && /_\d{4}-\d{2}-\d{2}$/.test(id) ? id.slice(-10) : null);
    this.sql.exec(
      `INSERT INTO recs (tbl, id, date, end_date, occ, series, json) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tbl, id) DO UPDATE SET date = excluded.date, end_date = excluded.end_date, occ = excluded.occ, series = excluded.series, json = excluded.json`,
      doc.table,
      id,
      r.date ?? null,
      r.endDate ?? null,
      occ ?? null,
      r.recurrence && !r.seriesId ? 1 : 0,
      json,
    );
  }

  /** Récupère les changements faits dans l'app (sur n'importe quel appareil) depuis la dernière fois. */
  async pull() {
    const fs = this.fs();
    const { changed, cursor } = await fs.changesSince(Number(this.get('cursor') || 0));
    const names = changed.filter((c) => KEEP_TABLES.has(c.table) && (c.table !== 'settings' || c.name.endsWith('/settings__telegram'))).map((c) => c.name);
    if (names.length) for (const d of await fs.batchGet([...new Set(names)])) this.store(d);
    this.set('cursor', cursor);
    return names.length;
  }

  prefs(): AssistantPrefs {
    const r = this.sql.exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'settings' AND id = 'telegram'").toArray()[0];
    const rec = r ? JSON.parse(r.json) : null;
    return prefsOf(rec && !rec.deleted ? rec.value : null);
  }
  tasksAround(today: string): Task[] {
    const { from, to } = windowOf(today);
    return this.sql
      .exec<{ json: string }>(
        `SELECT json FROM recs WHERE tbl = 'tasks' AND (series = 1 OR (date BETWEEN ? AND ?) OR (occ BETWEEN ? AND ?) OR (end_date >= ? AND date <= ?))`,
        from,
        to,
        from,
        to,
        from,
        to,
      )
      .toArray()
      .map((r) => JSON.parse(r.json));
  }
  log(date: string): DayLog | undefined {
    const r = this.sql.exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'daylogs' AND id = ?", date).toArray()[0];
    const l = r ? JSON.parse(r.json) : undefined;
    return l && !l.deleted ? l : undefined;
  }

  // ---------- chaque minute ----------
  async tick(nowMs = Date.now()) {
    const chat = this.chat();
    if (!chat || !this.get('refresh')) return { skipped: 'non connecté' };
    try {
      await this.pull();
      const prefs = this.prefs();
      const { date: today } = localNow(nowMs, prefs.tz);
      const tasks = this.tasksAround(today);
      const isSent = (key: string) => this.sql.exec('SELECT 1 FROM sent WHERE key = ?', key).toArray().length > 0;
      const out = planMessages(tasks, this.log(today), prefs, nowMs, isSent);
      for (const m of out) {
        const n = this.sql
          .exec<{ n: number }>('INSERT INTO sent (key, at, task_id, date, open, text) VALUES (?, ?, ?, ?, ?, ?) RETURNING n', m.key, nowMs, m.kind === 'recap' ? null : m.task.id, m.date, m.kind === 'task' ? 1 : 0, m.text)
          .one().n;
        try {
          const msg = await sendMessage(this.env, chat, m.text, m.kind === 'task' ? BUTTONS(n) : undefined);
          this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
        } catch (err) {
          // Pas envoyé : on réessaiera à la minute suivante.
          this.sql.exec('DELETE FROM sent WHERE n = ?', n);
          throw err;
        }
      }
      await this.closeFinished(chat);
      this.sql.exec('DELETE FROM sent WHERE at < ?', nowMs - 40 * 864e5);
      this.set('lastTick', nowMs);
      this.set('lastError', null);
      return { sent: out.map((m) => m.key) };
    } catch (err: any) {
      this.set('lastError', `${new Date(nowMs).toISOString()} ${err?.message || err}`);
      throw err;
    }
  }

  /** Tâche cochée dans l'app après l'envoi du rappel : on retire les boutons, pour ne pas relancer. */
  async closeFinished(chat: number) {
    const open = this.sql.exec<{ n: number; task_id: string; msg: number; text: string; at: number }>('SELECT n, task_id, msg, text, at FROM sent WHERE open = 1').toArray();
    for (const s of open) {
      const r = this.sql.exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'tasks' AND id = ?", s.task_id).toArray()[0];
      const t: Task | undefined = r ? JSON.parse(r.json) : undefined;
      const stale = Date.now() - s.at > 3 * 864e5;
      if (t && (t.deleted || isClosed(t))) {
        if (s.msg) await closeMessage(this.env, chat, s.msg, `${s.text}\n\n${t.deleted ? '🗑 Supprimée dans le planner.' : '✅ Déjà cochée dans le planner.'}`).catch(() => {});
        this.sql.exec('UPDATE sent SET open = 0 WHERE n = ?', s.n);
      } else if (stale) this.sql.exec('UPDATE sent SET open = 0 WHERE n = ?', s.n);
    }
  }

  // ---------- boutons « Fait », « Dans 1 h », « Demain » ----------
  async applyAction(action: Action, taskId: string, nowMs = Date.now()): Promise<string> {
    const fs = this.fs();
    const prefs = this.prefs();
    const today = localNow(nowMs, prefs.tz).date;
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await fs.get('tasks', taskId);
      let rec: Task;
      if (doc) {
        const cur = doc.record as Task;
        if (cur.deleted) return '🗑 Cette tâche a été supprimée dans le planner.';
        if (isClosed(cur)) return '✅ Déjà cochée dans le planner.';
        const patch = actionPatch(action, cur, prefs, nowMs);
        rec = patchRecord(cur, patch, nowMs).record;
        try {
          await fs.put('tasks', rec, doc);
        } catch (err: any) {
          if (err.status === 400 || err.status === 409 || err.status === 412) continue; // modifiée entre-temps : on relit
          throw err;
        }
        this.store({ ...doc, record: rec });
        return actionReply(action, patch, today);
      }
      // Occurrence d'une tâche récurrente pas encore enregistrée : on la crée, comme le fait l'app.
      const m = /^(.*)_(\d{4}-\d{2}-\d{2})$/.exec(taskId);
      const series = m ? await fs.get('tasks', m[1]) : null;
      const v = series && !series.record.deleted ? expandTasks([series.record as Task], m![2], m![2]).find((x) => x.id === taskId) : undefined;
      if (!v) return "Je ne retrouve plus cette tâche dans le planner.";
      const patch = actionPatch(action, v, prefs, nowMs);
      rec = materializeRecord(v, patch, nowMs);
      try {
        await fs.put('tasks', rec, null);
      } catch (err: any) {
        if (err.status === 400 || err.status === 409 || err.status === 412) continue;
        throw err;
      }
      this.store({ name: fs.docName('tasks', rec.id), table: 'tasks', record: rec, updateTime: '' });
      return actionReply(action, patch, today);
    }
    return 'La tâche vient de changer dans le planner, réessaie dans un instant.';
  }

  async onTelegram(u: any) {
    const chat = this.chat();
    if (u.callback_query) {
      const q = u.callback_query;
      if (!chat || q.message?.chat?.id !== chat) return;
      const [a, n] = String(q.data || '').split(':');
      const s = this.sql.exec<{ task_id: string; date: string; text: string }>('SELECT task_id, date, text FROM sent WHERE n = ?', Number(n)).toArray()[0];
      if (a === 'x' && s) {
        let reply: string;
        try {
          reply = await this.muteSender(s.task_id);
        } catch (err: any) {
          reply = 'Oups, le planner ne répond pas. Réessaie dans un instant.';
          this.set('lastError', `${new Date().toISOString()} e-mail : ${err?.message || err}`);
        }
        await tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text: reply });
        await closeMessage(this.env, chat, q.message.message_id, `${s.text}\n\n${reply}`).catch(() => {});
        return;
      }
      const action = ACTIONS[a];
      if (!s || !action) {
        await tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text: 'Ce rappel a expiré.' });
        return;
      }
      let reply: string;
      try {
        reply = await this.applyAction(action, s.task_id);
      } catch (err: any) {
        await tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text: 'Oups, le planner ne répond pas. Réessaie dans un instant.', show_alert: true });
        this.set('lastError', `${new Date().toISOString()} bouton : ${err?.message || err}`);
        return;
      }
      await tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text: reply });
      await closeMessage(this.env, chat, q.message.message_id, `${s.text}\n\n${reply}`).catch(() => {});
      this.sql.exec('UPDATE sent SET open = 0 WHERE n = ?', Number(n));
      return;
    }
    const msg = u.message;
    if (!msg?.chat || msg.chat.type !== 'private') return;
    const text: string = msg.text || '';
    const start = /^\/start\s+(\S+)/.exec(text);
    if (start) {
      const code = this.get('linkcode');
      const exp = Number(this.get('linkexp') || 0);
      if (code && start[1] === code && exp > Date.now()) {
        this.set('chat', msg.chat.id);
        this.set('chatName', msg.from?.username ? `@${msg.from.username}` : msg.from?.first_name || 'Telegram');
        this.set('linkcode', null);
        await sendMessage(this.env, msg.chat.id, `C'est fait ${msg.from?.first_name || ''} ! 🌸 Je suis ton assistant Life Planner.\n\nChaque matin, je t'envoie le récap de ta journée, et je te rappelle tes rendez-vous et tes tâches. Tout se règle dans les Paramètres de l'app.\n\nCommandes : /aujourdhui pour ton récap maintenant.`);
      } else if (msg.chat.id !== chat) {
        await sendMessage(this.env, msg.chat.id, "Ce lien a expiré. Ouvre Life Planner → Paramètres → Assistant Telegram, puis touche « Connecter Telegram ».");
      }
      return;
    }
    // Tout autre compte Telegram est ignoré : le bot ne parle qu'à toi.
    if (!chat || msg.chat.id !== chat) return;
    if (/^\/(aujourdhui|today|recap)/i.test(text)) {
      await this.pull().catch(() => {});
      const prefs = this.prefs();
      const today = localNow(Date.now(), prefs.tz).date;
      await sendMessage(this.env, chat, recapText(this.tasksAround(today), this.log(today), today));
      return;
    }
    await sendMessage(this.env, chat, "Je t'écris pour tes récaps et tes rappels. Pour ajouter ou modifier quelque chose, utilise ton Life Planner.\n\n/aujourdhui : le récap de ta journée.");
  }

  // ---------- e-mails importants (script Gmail) ----------
  mailKey(create = false) {
    let k = this.get('mailkey');
    if (!k && create) {
      k = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
      this.set('mailkey', k);
    }
    return k;
  }
  mailRules() {
    const p = this.prefs();
    return { active: !!this.chat() && p.mail && !p.paused && p.mailRules.length > 0, rules: p.mailRules };
  }
  async onMail(m: { id?: string; from?: string; subject?: string; snippet?: string; link?: string }) {
    const chat = this.chat();
    const { active, rules } = this.mailRules();
    if (!chat || !active || !m.id || !m.from) return { sent: false };
    if (!mailMatches(rules, m.from, m.subject || '')) return { sent: false };
    const key = `mail:${m.id}`;
    if (this.sql.exec('SELECT 1 FROM sent WHERE key = ?', key).toArray().length) return { sent: false };
    const { name, address } = parseFrom(m.from);
    const text = `✉️ E-mail important de ${name || address}${name ? ` (${address})` : ''}\n${m.subject || '(sans objet)'}${m.snippet ? `\n\n${m.snippet.slice(0, 200)}` : ''}`;
    const n = this.sql.exec<{ n: number }>('INSERT INTO sent (key, at, task_id, open, text) VALUES (?, ?, ?, 0, ?) RETURNING n', key, Date.now(), address, text).one().n;
    const buttons: any[][] = [];
    if (m.link && /^https:\/\/mail\.google\.com\//.test(m.link)) buttons.push([{ text: 'Ouvrir dans Gmail', url: m.link }]);
    buttons.push([{ text: '🔕 Plus jamais de cet expéditeur', callback_data: `x:${n}` }]);
    try {
      const msg = await sendMessage(this.env, chat, text, buttons);
      this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
    } catch (err) {
      this.sql.exec('DELETE FROM sent WHERE n = ?', n);
      throw err;
    }
    return { sent: true };
  }
  /** « Plus jamais de cet expéditeur » : ajoute une exclusion aux règles, dans les réglages de l'app. */
  async muteSender(address: string): Promise<string> {
    const fs = this.fs();
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await fs.get('settings', 'telegram');
      if (!doc) return 'Réglages introuvables.';
      const cur = doc.record;
      const value = prefsOf(cur.value);
      if (value.mailRules.includes(`-${address}`)) return `🔕 ${address} est déjà exclu.`;
      const rec = patchRecord(cur, { value: { ...value, mailRules: [...value.mailRules, `-${address}`] } } as any, Date.now()).record;
      try {
        await fs.put('settings', rec, doc);
      } catch (err: any) {
        if (err.status === 400 || err.status === 409 || err.status === 412) continue;
        throw err;
      }
      this.store({ ...doc, record: rec });
      return `🔕 C'est noté : plus d'alerte pour ${address}. Tu peux changer ça dans les Paramètres.`;
    }
    return 'Réessaie dans un instant.';
  }

  // ---------- API pour l'app ----------
  async auth(idToken: string) {
    if (!idToken) throw new HttpError(401, 'Connecte-toi d’abord à la synchronisation');
    const u = await lookupUser(this.env, idToken).catch(() => {
      throw new HttpError(401, 'Connexion expirée : reconnecte-toi à la synchronisation');
    });
    const owner = this.env.OWNER_UID || this.get('uid');
    if (owner && owner !== u.uid) throw new HttpError(403, 'Cet assistant est déjà associé à un autre compte Life Planner.');
    return u;
  }

  async api(path: string, body: any, origin: string) {
    if (path === 'link') {
      const u = await this.auth(body.idToken);
      if (!body.refreshToken) throw new HttpError(400, 'Jeton manquant');
      const t = await refreshIdToken(this.env, body.refreshToken);
      if (t.uid !== u.uid) throw new HttpError(403, 'Compte incohérent');
      if (this.get('uid') !== u.uid) {
        this.sql.exec('DELETE FROM recs');
        this.set('cursor', 0);
      }
      this.set('uid', u.uid);
      this.set('refresh', t.refreshToken);
      this.set('idtoken', t.idToken);
      this.set('idexp', t.expiresAt);
      const me = await tg<{ username: string }>(this.env, 'getMe');
      this.set('bot', me.username);
      await tg(this.env, 'setWebhook', { url: `${origin}/telegram`, secret_token: await webhookSecret(this.env.TELEGRAM_BOT_TOKEN), allowed_updates: ['message', 'callback_query'] });
      const code = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
      this.set('linkcode', code);
      this.set('linkexp', Date.now() + 15 * 60 * 1000);
      // Première lecture des données en arrière-plan (peut prendre quelques secondes).
      this.ctx.waitUntil(this.pull().catch((e) => this.set('lastError', String(e?.message || e))));
      return { link: `https://t.me/${me.username}?start=${code}`, bot: me.username };
    }
    const u = await this.auth(body.idToken);
    if (this.get('uid') !== u.uid) return { linked: false };
    if (path === 'status') {
      return { linked: !!this.chat(), chatName: this.get('chatName'), bot: this.get('bot'), lastTick: Number(this.get('lastTick') || 0) || null, lastError: this.get('lastError') };
    }
    if (path === 'test') {
      const chat = this.chat();
      if (!chat) throw new HttpError(409, 'Telegram n’est pas encore connecté');
      await this.pull().catch(() => {});
      const prefs = this.prefs();
      const today = localNow(Date.now(), prefs.tz).date;
      await sendMessage(this.env, chat, `👋 Message test du Life Planner : tout fonctionne !\n\nVoici à quoi ressemblera ton récap de ${prefs.recapTime.replace(':', ' h ')} :\n${recapText(this.tasksAround(today), this.log(today), today)}${prefs.paused ? '\n\n⏸ Les messages sont suspendus en ce moment.' : ''}`);
      return { ok: true };
    }
    if (path === 'mailkey') return { key: this.mailKey(true) };
    if (path === 'unlink') {
      for (const k of ['chat', 'chatName', 'refresh', 'idtoken', 'idexp', 'linkcode']) this.set(k, null);
      this.sql.exec('DELETE FROM sent');
      return { ok: true };
    }
    throw new HttpError(404, 'Inconnu');
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/telegram') {
        await this.onTelegram(await req.json());
        return new Response('ok');
      }
      if (url.pathname === '/mail/rules' || url.pathname === '/mail') {
        const k = this.mailKey();
        if (!k || req.headers.get('x-mail-key') !== k) return Response.json({ error: 'Clé invalide' }, { status: 403 });
        if (url.pathname === '/mail/rules') {
          await this.pull().catch(() => {});
          return Response.json(this.mailRules());
        }
        return Response.json(await this.onMail(await req.json()));
      }
      if (url.pathname === '/tick') return Response.json(await this.tick(Number(url.searchParams.get('now')) || undefined));
      if (url.pathname.startsWith('/api/')) {
        const body = await req.json().catch(() => ({}));
        return Response.json(await this.api(url.pathname.slice(5), body, url.searchParams.get('origin') || url.origin));
      }
      return new Response('Not found', { status: 404 });
    } catch (err: any) {
      return Response.json({ error: err?.message || String(err) }, { status: err instanceof HttpError ? err.status : 500 });
    }
  }
}

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || 'https://anaismessalti.github.io').split(',').map((s) => s.trim());
  if (!allowed.includes(origin)) return {};
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' };
}

const stub = (env: Env) => env.ASSISTANT.get(env.ASSISTANT.idFromName('anais'));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/telegram' && req.method === 'POST') {
      if (req.headers.get('x-telegram-bot-api-secret-token') !== (await webhookSecret(env.TELEGRAM_BOT_TOKEN))) return new Response('forbidden', { status: 403 });
      // Toujours répondre 200 à Telegram (sinon il renvoie la même mise à jour en boucle).
      const r = await stub(env).fetch('https://do/telegram', { method: 'POST', body: await req.text() });
      return new Response(r.ok ? 'ok' : 'ignored');
    }
    if (url.pathname.startsWith('/api/')) {
      const h = cors(req, env);
      if (req.method === 'OPTIONS') return new Response(null, { status: h['access-control-allow-origin'] ? 204 : 403, headers: h });
      if (req.method !== 'POST' || !h['access-control-allow-origin']) return Response.json({ error: 'Origine non autorisée' }, { status: 403, headers: h });
      const r = await stub(env).fetch(`https://do${url.pathname}?origin=${encodeURIComponent(url.origin)}`, { method: 'POST', body: await req.text() });
      return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', ...h } });
    }
    if (url.pathname === '/mail' || url.pathname === '/mail/rules') {
      // Appelé par le script Gmail (serveurs Google), protégé par la clé propre à l'assistant.
      return stub(env).fetch(`https://do${url.pathname}`, { method: req.method, headers: { 'x-mail-key': req.headers.get('x-mail-key') || '' }, body: req.method === 'POST' ? await req.text() : undefined });
    }
    if (url.pathname === '/') return new Response('Assistant Life Planner : en ligne ✓', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(stub(env).fetch('https://do/tick').then((r) => r.text()));
  },
} satisfies ExportedHandler<Env>;
