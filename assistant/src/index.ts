// Assistant Telegram du Life Planner : Cloudflare Worker (offre gratuite) + un Durable Object qui garde l'état.
// Chaque minute : lecture des changements dans Firebase (la même synchro que l'app), puis envoi des rappels dus.
import { DurableObject } from 'cloudflare:workers';
import type { DayLog, Task } from '../../src/db/types';
import { expandTasks, isClosed, type TaskView } from '../../src/lib/expand';
import { materializeRecord, patchRecord } from '../../src/lib/sync/stamp';
import { mailExcluded, mailMatches, parseFrom } from '../../src/lib/mailRules';
import { billTask, detectBill } from '../../src/lib/bills';
import { alreadyIn, apptTitle, detectAppointment, findEvent, type Appointment } from '../../src/lib/appointments';
import { eur, guessCategory, parseAmount, payId } from '../../src/lib/payments';
import { eveningDone, eveningOptions, MOOD_BUTTONS, type LogLite, type TrackerLite } from './evening';
import { stampRecord } from '../../src/lib/sync/stamp';
import { conflict, Firestore, lookupUser, refreshIdToken, type FbEnv, type RemoteDoc } from './firestore';
import { actionPatch, actionReply, planMessages, snoozeAt, snoozeReply, taskText, prefsOf, proactiveMessages, recapText, weekPlan, windowOf, type Action, type AssistantPrefs, type Suggestion } from './plan';
import { closeMessage, permanent, sendMessage, tg, webhookSecret, type Button, type TgEnv } from './telegram';
import { absMin, frDay, frTime, isoAdd, leDay, localNow, toMin } from './time';

export interface Env extends FbEnv, TgEnv {
  ASSISTANT: DurableObjectNamespace<Assistant>;
  /** Origines autorisées à appeler l'API (l'app sur GitHub Pages), séparées par des virgules. */
  ALLOWED_ORIGINS?: string;
  /** E-mail du compte Life Planner (Firebase) autorisé, en secret. Sans lui (ou OWNER_UID), personne ne peut connecter l'assistant. */
  OWNER_EMAIL?: string;
  /** Variante : identifiant Firebase du seul compte autorisé. */
  OWNER_UID?: string;
}

const KEEP_TABLES = new Set(['tasks', 'settings', 'daylogs', 'trackers', 'budgetCategories']);
/** Version du miroir : en l'augmentant, l'assistant relit une fois toutes les données (nouvelles tables suivies). */
const MIRROR_VERSION = 2;
const PULL_PAGES = 5;
// Préfixes des boutons (callback_data) : d/h/t rappel de tâche, p suggestion, b/i proposition, x expéditeur,
// j/k/m bilan du soir, c/z paiement. Chacun doit rester unique.
const ACTIONS: Record<string, Action> = { d: 'done', h: 'hour', t: 'tomorrow' };
const BUTTONS = (n: number): Button[][] => [
  [
    { text: '✅ Fait', callback_data: `d:${n}` },
    { text: '⏳ Dans 1 h', callback_data: `h:${n}` },
    { text: '📆 Demain', callback_data: `t:${n}` },
  ],
];

/** Un bouton par suggestion encore à planifier (« Rappeler la mutuelle → jeudi »). */
function suggestionButtons(n: number, list: (Suggestion & { done?: boolean })[], today: string): Button[][] | undefined {
  const rows = list
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !s.done)
    .map(({ s, i }) => [{ text: `📅 ${s.title.length > 28 ? s.title.slice(0, 27) + '…' : s.title} → ${frDay(s.date, today)}`, callback_data: `p:${n}:${i}` }]);
  return rows.length ? rows : undefined;
}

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
    // v2 : échéances, tâches à faire et données des suggestions (colonnes ajoutées, rien n'est perdu).
    for (const sql of ['ALTER TABLE recs ADD COLUMN due TEXT', 'ALTER TABLE recs ADD COLUMN live INTEGER', 'ALTER TABLE sent ADD COLUMN data TEXT']) {
      try {
        this.sql.exec(sql);
      } catch {}
    }
    this.sql.exec(`
      CREATE INDEX IF NOT EXISTS recs_live ON recs (tbl, live);
      CREATE INDEX IF NOT EXISTS recs_end ON recs (tbl, end_date);
      CREATE INDEX IF NOT EXISTS sent_open ON sent (open);
      CREATE INDEX IF NOT EXISTS sent_at ON sent (at);
      CREATE TABLE IF NOT EXISTS snooze (task_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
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
    if (doc.table === 'daylogs')
      json = JSON.stringify({ id: r.id, date: r.date, essentials: r.essentials, items: (r.items || []).map((i: any) => i.trackerId), mood: r.mood, closedAt: r.closedAt, deleted: r.deleted });
    else if (doc.table === 'trackers') json = JSON.stringify({ id: r.id, name: r.name, group: r.group, hidden: r.hidden, order: r.order, deleted: r.deleted });
    else if (doc.table === 'budgetCategories') json = JSON.stringify({ id: r.id, name: r.name, kind: r.kind, order: r.order, deleted: r.deleted });
    else if (doc.table === 'settings') {
      if (id !== 'telegram') return;
      json = JSON.stringify(r);
    } else json = JSON.stringify(r);
    const occ = r.occurrenceDate || (r.seriesId && /_\d{4}-\d{2}-\d{2}$/.test(id) ? id.slice(-10) : null);
    this.sql.exec(
      `INSERT INTO recs (tbl, id, date, end_date, occ, series, json, due, live) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tbl, id) DO UPDATE SET date = excluded.date, end_date = excluded.end_date, occ = excluded.occ, series = excluded.series, json = excluded.json, due = excluded.due, live = excluded.live`,
      doc.table,
      id,
      r.date ?? null,
      r.endDate ?? null,
      occ ?? null,
      r.recurrence && !r.seriesId ? 1 : 0,
      json,
      r.dueDate ?? null,
      doc.table === 'tasks' && !r.deleted && r.status !== 'done' && !r.outcome ? 1 : 0,
    );
  }

  /**
   * Récupère les changements faits dans l'app (sur n'importe quel appareil) depuis la dernière fois.
   * Au plus PULL_PAGES pages par appel (limite de 50 sous-requêtes des Workers gratuits) : une grosse
   * première synchro se fait en plusieurs minutes, et reprend là où elle s'était arrêtée.
   */
  private pulling: Promise<number> | null = null;
  pull(): Promise<number> {
    if (!this.pulling) this.pulling = this.pullPages().finally(() => (this.pulling = null));
    return this.pulling;
  }
  private async pullPages() {
    const fs = this.fs();
    if (Number(this.get('mirror') || 1) < MIRROR_VERSION) {
      this.set('cursor', 0);
      this.set('scan', null);
      this.set('mirror', MIRROR_VERSION);
    }
    const cursor = Number(this.get('cursor') || 0);
    // Une synchro en cours reprend où elle s'était arrêtée ; sinon on repart du curseur (avec 2 min de marge).
    const scan: { from: string; after?: { srv: string; name: string }; max: number } = JSON.parse(this.get('scan') || 'null') || {
      from: new Date(Math.max(0, cursor - 2 * 60 * 1000)).toISOString(),
      max: cursor,
    };
    let count = 0;
    for (let page = 0; page < PULL_PAGES; page++) {
      const { docs, more } = await fs.changesPage(scan.from, scan.after);
      const names = docs.filter((c) => KEEP_TABLES.has(c.table) && (c.table !== 'settings' || c.name.endsWith('/settings__telegram'))).map((c) => c.name);
      if (names.length) for (const d of await fs.batchGet([...new Set(names)])) this.store(d);
      count += names.length;
      for (const d of docs) scan.max = Math.max(scan.max, Date.parse(d.srv) || 0);
      if (docs.length) scan.after = { srv: docs[docs.length - 1].srv, name: docs[docs.length - 1].name };
      if (!more) {
        this.set('cursor', scan.max);
        this.set('scan', null);
        return count;
      }
      this.set('scan', JSON.stringify(scan));
    }
    return count;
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
        // Une sous-requête par index (plutôt qu'un grand OR qui parcourrait toutes les tâches chaque minute).
        `SELECT json FROM recs WHERE tbl = 'tasks' AND id IN (
           SELECT id FROM recs WHERE tbl = 'tasks' AND series = 1
           UNION SELECT id FROM recs WHERE tbl = 'tasks' AND date BETWEEN ? AND ?
           UNION SELECT id FROM recs WHERE tbl = 'tasks' AND occ BETWEEN ? AND ?
           UNION SELECT id FROM recs WHERE tbl = 'tasks' AND end_date >= ? AND date <= ?
           UNION SELECT id FROM recs WHERE tbl = 'tasks' AND live = 1 AND (date IS NULL OR date < ? OR due BETWEEN ? AND ?))`,
        from,
        to,
        from,
        to,
        from,
        to,
        today,
        today,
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
    const errors: string[] = [];
    // Firestore indisponible (quota, panne) : on continue avec la dernière copie, les rappels partent quand même.
    await this.pull().catch((e) => errors.push(`synchro : ${e?.message || e}`));
    try {
      const prefs = this.prefs();
      const { date: today } = localNow(nowMs, prefs.tz);
      const tasks = this.tasksAround(today);
      const isSent = (key: string) => this.sql.exec('SELECT 1 FROM sent WHERE key = ?', key).toArray().length > 0;
      const out = planMessages(tasks, this.log(today), prefs, nowMs, isSent);
      const sentKeys: string[] = [];
      for (const m of out) {
        // Tâche cochée via un bouton pendant ce passage : on ne l'envoie pas.
        if (m.kind === 'task' && this.taskClosed(m.task.id)) continue;
        const n = this.sql
          .exec<{ n: number }>('INSERT INTO sent (key, at, task_id, date, open, text) VALUES (?, ?, ?, ?, ?, ?) RETURNING n', m.key, nowMs, m.kind === 'recap' ? null : m.task.id, m.date, m.kind === 'task' ? 1 : 0, m.text)
          .one().n;
        if (await this.deliver(n, () => sendMessage(this.env, chat, m.text, m.kind === 'task' ? BUTTONS(n) : undefined), errors)) sentKeys.push(m.key);
      }
      if (!prefs.paused) await this.sendSnoozed(chat, today, absMin(today, localNow(nowMs, prefs.tz).min), errors);
      for (const p of proactiveMessages(tasks, this.log(today), prefs, nowMs, isSent)) {
        const n = this.sql
          .exec<{ n: number }>('INSERT INTO sent (key, at, date, open, text, data) VALUES (?, ?, ?, 0, ?, ?) RETURNING n', p.key, nowMs, p.date, p.text, JSON.stringify(p.suggestions))
          .one().n;
        await this.deliver(n, () => sendMessage(this.env, chat, p.text, suggestionButtons(n, p.suggestions, today)), errors);
      }
      const { min } = localNow(nowMs, prefs.tz);
      const e = toMin(prefs.eveningTime || '21:30');
      if (prefs.evening && !prefs.paused && min >= e && min <= e + 90 && !isSent(`evening:${today}`) && !eveningDone(this.logLite(today))) await this.sendEvening(chat, today, `evening:${today}`);
      await this.closeFinished(chat).catch((e) => errors.push(`boutons : ${e?.message || e}`));
      // Ménage une fois par jour seulement (évite de parcourir la table chaque minute).
      if (this.get('purged') !== today) {
        this.sql.exec('DELETE FROM sent WHERE at < ?', nowMs - 40 * 864e5);
        this.set('purged', today);
      }
      return { sent: sentKeys };
    } catch (err: any) {
      errors.push(String(err?.message || err));
      throw err;
    } finally {
      this.set('lastTick', nowMs);
      this.set('lastError', errors.length ? `${new Date(nowMs).toISOString()} ${errors.join(' · ')}` : null);
    }
  }

  /**
   * Envoie un message déjà réservé dans `sent` (ligne n). Coupure réseau ou 429 : la ligne est retirée et on
   * réessaie à la minute suivante. Message refusé par Telegram (4xx) : on garde la ligne pour ne pas boucler.
   */
  async deliver(n: number, send: () => Promise<{ message_id: number }>, errors: string[]) {
    try {
      const msg = await send();
      this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
      return true;
    } catch (err: any) {
      if (permanent(err)) this.sql.exec('UPDATE sent SET open = 0 WHERE n = ?', n);
      else this.sql.exec('DELETE FROM sent WHERE n = ?', n);
      errors.push(String(err?.message || err));
      return false;
    }
  }

  /** La tâche (ou l'occurrence d'une tâche récurrente) telle que l'app l'affiche, d'après la copie locale. */
  taskView(id: string, today: string): TaskView | undefined {
    const { from, to } = windowOf(today);
    return expandTasks(this.tasksAround(today), from, to).find((x) => x.id === id);
  }

  /** Rappels repoussés d'une heure (« Dans 1 h » sur un rappel envoyé en avance). */
  async sendSnoozed(chat: number, today: string, now: number, errors: string[]) {
    for (const z of this.sql.exec<{ task_id: string; at: number }>('SELECT task_id, at FROM snooze WHERE at <= ?', now).toArray()) {
      this.sql.exec('DELETE FROM snooze WHERE task_id = ?', z.task_id);
      const t = this.taskView(z.task_id, today);
      if (!t || isClosed(t) || now > z.at + 60) continue;
      const n = this.sql
        .exec<{ n: number }>('INSERT INTO sent (key, at, task_id, date, open, text) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT (key) DO NOTHING RETURNING n', `snooze:${t.id}:${z.at}`, Date.now(), t.id, t.date, taskText(t, today))
        .toArray()[0]?.n;
      if (n) await this.deliver(n, () => sendMessage(this.env, chat, taskText(t, today), BUTTONS(n)), errors);
    }
  }

  taskClosed(id: string) {
    const r = this.sql.exec<{ live: number }>("SELECT live FROM recs WHERE tbl = 'tasks' AND id = ?", id).toArray()[0];
    return !!r && !r.live;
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
    if (action === 'hour') {
      // Rappel envoyé en avance : on le renvoie dans 1 h sans déplacer la tâche.
      const prefs = this.prefs();
      const today = localNow(nowMs, prefs.tz).date;
      const t = this.taskView(taskId, today);
      const at = t && !isClosed(t) ? snoozeAt(t, prefs, nowMs) : null;
      if (at !== null) {
        this.sql.exec('INSERT INTO snooze (task_id, at) VALUES (?, ?) ON CONFLICT (task_id) DO UPDATE SET at = excluded.at', taskId, at);
        return snoozeReply(at, today);
      }
    }
    return this.changeTask(taskId, nowMs, (t, prefs, today) => {
      const patch = actionPatch(action, t, prefs, nowMs);
      return { patch, reply: actionReply(action, patch, today) };
    });
  }

  /** Modifie une tâche dans Firebase comme le ferait l'app (relecture si elle a changé entre-temps). */
  async changeTask(taskId: string, nowMs: number, build: (t: Task, prefs: AssistantPrefs, today: string) => { patch: Partial<Task>; reply: string }): Promise<string> {
    const fs = this.fs();
    const prefs = this.prefs();
    const today = localNow(nowMs, prefs.tz).date;
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await fs.get('tasks', taskId);
      let rec: Task;
      if (doc) {
        const cur = doc.record as Task;
        if (cur.deleted) return '🗑 Cette tâche a été supprimée dans le planner.';
        if (isClosed(cur)) return cur.kind === 'event' ? '✅ Déjà à jour dans ton agenda.' : '✅ Déjà cochée dans le planner.';
        const { patch, reply } = build(cur, prefs, today);
        rec = patchRecord(cur, patch, nowMs).record;
        try {
          await fs.put('tasks', rec, doc);
        } catch (err: any) {
          if (conflict(err)) continue; // modifiée entre-temps : on relit
          throw err;
        }
        this.store({ ...doc, record: rec });
        return reply;
      }
      // Occurrence d'une tâche récurrente pas encore enregistrée : on la crée, comme le fait l'app.
      const m = /^(.*)_(\d{4}-\d{2}-\d{2})$/.exec(taskId);
      const series = m ? await fs.get('tasks', m[1]) : null;
      const v = series && !series.record.deleted ? expandTasks([series.record as Task], m![2], m![2]).find((x) => x.id === taskId) : undefined;
      if (!v) return "Je ne retrouve plus cette tâche dans le planner.";
      const { patch, reply } = build(v, prefs, today);
      rec = materializeRecord(v, patch, nowMs);
      try {
        await fs.put('tasks', rec, null);
      } catch (err: any) {
        if (conflict(err)) continue;
        throw err;
      }
      this.store({ name: fs.docName('tasks', rec.id), table: 'tasks', record: rec, updateTime: '' });
      return reply;
    }
    return 'La tâche vient de changer dans le planner, réessaie dans un instant.';
  }

  async onTelegram(u: any) {
    const chat = this.chat();
    if (u.callback_query) {
      const q = u.callback_query;
      if (!chat || q.message?.chat?.id !== chat) return;
      const [a, n, i] = String(q.data || '').split(':');
      const s0 = this.sql.exec<{ task_id: string; date: string; text: string; data: string | null }>('SELECT task_id, date, text, data FROM sent WHERE n = ?', Number(n)).toArray()[0];
      const s = s0;
      if ((a === 'p' || a === 'b' || a === 'i') && s0) {
        let reply: string;
        try {
          reply = await this.onProactiveButton(a, s0, Number(i));
        } catch (err: any) {
          reply = 'Oups, le planner ne répond pas. Réessaie dans un instant.';
          this.set('lastError', `${new Date().toISOString()} bouton : ${err?.message || err}`);
        }
        await tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text: reply });
        if (a !== 'p') await closeMessage(this.env, chat, q.message.message_id, `${s0.text}\n\n${reply}`).catch(() => {});
        else {
          const left = (JSON.parse(s0.data || '[]') as (Suggestion & { done?: boolean })[]).map((x, k) => (k === Number(i) ? { ...x, done: true } : x));
          this.sql.exec('UPDATE sent SET data = ? WHERE n = ?', JSON.stringify(left), Number(n));
          await tg(this.env, 'editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: suggestionButtons(Number(n), left, localNow(Date.now(), this.prefs().tz).date) || [] } }).catch(() => {});
        }
        return;
      }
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
      if (['j', 'm', 'k', 'c', 'z'].includes(a) && s0) {
        try {
          await this.onButton(a, Number(n), Number(i), s0, q, chat);
        } catch (err: any) {
          this.set('lastError', `${new Date().toISOString()} bouton : ${err?.message || err}`);
          await tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text: 'Oups, le planner ne répond pas. Réessaie dans un instant.', show_alert: true }).catch(() => {});
        }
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
        const first = msg.from?.first_name ? `, ${msg.from.first_name}` : '';
        await sendMessage(
          this.env,
          msg.chat.id,
          `C'est fait${first} ! 🌸 Je suis ton assistant Life Planner.\n\nJe t'écris le matin (ton récap), à midi (ce qu'il te reste), le soir (ton bilan) et le dimanche (ta semaine). Je te rappelle tes rendez-vous et tes tâches, et je te préviens des factures, devis, rendez-vous Doctolib et paiements Apple Pay. Tout se règle dans les Paramètres de l'app.\n\n/aujourdhui : ton récap\n/semaine : les 7 prochains jours\n/bilan : le bilan du soir`,
        );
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
    if (/^\/(bilan|soir)/i.test(text)) {
      await this.pull().catch(() => {});
      const today = localNow(Date.now(), this.prefs().tz).date;
      if (!(await this.sendEvening(chat, today, `ask:${Date.now()}`))) await sendMessage(this.env, chat, 'Aucun suivi du journal à te proposer.');
      return;
    }
    if (/^\/(semaine|week)/i.test(text)) {
      await this.pull().catch(() => {});
      const prefs = this.prefs();
      const today = localNow(Date.now(), prefs.tz).date;
      const w = weekPlan(this.tasksAround(today), today);
      const n = this.sql.exec<{ n: number }>('INSERT INTO sent (key, at, date, open, text, data) VALUES (?, ?, ?, 0, ?, ?) RETURNING n', `ask:${Date.now()}`, Date.now(), today, w.text, JSON.stringify(w.suggestions)).one().n;
      const msg = await sendMessage(this.env, chat, w.text, suggestionButtons(n, w.suggestions, today));
      this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
      return;
    }
    await sendMessage(this.env, chat, "Je t'écris pour tes récaps et tes rappels. Pour ajouter ou modifier quelque chose, utilise ton Life Planner.\n\n/aujourdhui : le récap de ta journée\n/semaine : le plan des 7 prochains jours\n/bilan : le bilan du soir");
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
    const on = !!this.chat() && p.mail && !p.paused;
    return { active: on && p.mailRules.length > 0, rules: p.mailRules, bills: on && p.bills, appts: on && p.appts, apptRules: p.apptRules };
  }
  async onBill(chat: number, m: { id?: string; from?: string; subject?: string; link?: string }, bill: ReturnType<typeof detectBill> & {}, today: string) {
    const key = `mail:${m.id}`;
    if (this.sql.exec('SELECT 1 FROM sent WHERE key = ?', key).toArray().length) return { sent: false };
    const proposal = billTask(bill, today);
    const link = m.link && /^https:\/\/mail\.google\.com\//.test(m.link) ? m.link : undefined;
    const task = {
      id: `mail-${String(m.id).replace(/[^A-Za-z0-9_-]/g, '')}`,
      kind: 'task',
      title: proposal.title,
      priority: proposal.priority,
      date: proposal.date,
      ...(proposal.dueDate ? { dueDate: proposal.dueDate } : {}),
      description: `${m.subject || ''}${link ? `\n${link}` : ''}`.trim(),
      subtasks: [],
      status: 'todo',
    };
    const what = bill.kind === 'devis' ? 'Devis' : bill.autoDebit ? 'Facture (prélèvement)' : 'Facture';
    const due = bill.due ? ` · ${bill.kind === 'devis' ? 'valable jusqu’à' : bill.autoDebit ? 'prélevée' : 'à régler avant'} ${leDay(bill.due, today)}` : '';
    const text = `🧾 ${what} ${bill.vendor}${bill.amount ? ` · ${bill.amount}` : ''}${due}\n« ${m.subject || '(sans objet)'} »\nDe : ${parseFrom(m.from!).address}\n\nJe te propose d’ajouter « ${proposal.title} » ${leDay(proposal.date, today)}.`;
    const n = this.sql.exec<{ n: number }>('INSERT INTO sent (key, at, task_id, open, text, data) VALUES (?, ?, ?, 0, ?, ?) RETURNING n', key, Date.now(), parseFrom(m.from!).address, text, JSON.stringify({ task })).one().n;
    const buttons: any[][] = [[{ text: '➕ Ajouter au planner', callback_data: `b:${n}` }, { text: 'Ignorer', callback_data: `i:${n}` }]];
    if (link) buttons.push([{ text: 'Ouvrir dans Gmail', url: link }]);
    try {
      const msg = await sendMessage(this.env, chat, text, buttons);
      this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
    } catch (err) {
      this.sql.exec('DELETE FROM sent WHERE n = ?', n);
      throw err;
    }
    return { sent: true, bill: true };
  }
  /** Envoie une proposition (créer ou modifier) avec « Ajouter » / « Ignorer », sans doublon pour un même e-mail. */
  async propose(chat: number, key: string, text: string, data: unknown, addLabel: string | null, link?: string) {
    if (this.sql.exec('SELECT 1 FROM sent WHERE key = ?', key).toArray().length) return { sent: false };
    const n = this.sql.exec<{ n: number }>('INSERT INTO sent (key, at, open, text, data) VALUES (?, ?, 0, ?, ?) RETURNING n', key, Date.now(), text, JSON.stringify(data)).one().n;
    const buttons: any[][] = [];
    if (addLabel) buttons.push([{ text: addLabel, callback_data: `b:${n}` }, { text: 'Ignorer', callback_data: `i:${n}` }]);
    if (link) buttons.push([{ text: 'Ouvrir dans Gmail', url: link }]);
    try {
      const msg = await sendMessage(this.env, chat, text, buttons.length ? buttons : undefined);
      this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
    } catch (err) {
      this.sql.exec('DELETE FROM sent WHERE n = ?', n);
      throw err;
    }
    return { sent: true };
  }

  async onAppointment(chat: number, m: { id?: string; from?: string; subject?: string; link?: string }, a: Appointment, today: string) {
    const link = m.link && /^https:\/\/mail\.google\.com\//.test(m.link) ? m.link : undefined;
    const key = `mail:${m.id}`;
    const events = this.sql
      .exec<{ json: string }>(`SELECT json FROM recs WHERE tbl = 'tasks' AND date >= ? AND json LIKE '%"kind":"event"%'`, isoAdd(today, -1))
      .toArray()
      .map((r) => JSON.parse(r.json) as Task);
    const when = (d?: string, t?: string) => (d ? `${frDay(d, today)}${t ? ` à ${frTime(t)}` : ''}` : 'date inconnue');
    const quote = `« ${m.subject || '(sans objet)'} »\nDe : ${parseFrom(m.from || '').address || 'expéditeur inconnu'}`;
    if (a.action === 'cancel') {
      const ev = findEvent(events, a);
      if (!ev) return this.propose(chat, key, `❌ Rendez-vous annulé : ${a.who}, ${when(a.date, a.time)}.\nIl n'est pas dans ton agenda, rien à faire.\n${quote}`, null, null, link);
      return this.propose(
        chat,
        key,
        `❌ Rendez-vous annulé : ${a.who}, ${when(a.date, a.time)}.\nDans ton agenda : « ${ev.title} », ${when(ev.date, ev.time)}.\n${quote}`,
        { op: 'patch', taskId: ev.id, patch: { outcome: 'cancelled' }, reply: `❌ « ${ev.title} » est marqué annulé dans ton agenda.` },
        '❌ Marquer annulé',
        link,
      );
    }
    if (a.action === 'change') {
      const ev = findEvent(events, a);
      if (ev) {
        const patch: Partial<Task> = { date: a.date, ...(a.time ? { time: a.time } : {}), ...(a.location ? { location: a.location } : {}) };
        return this.propose(
          chat,
          key,
          `🔁 Rendez-vous déplacé : ${a.who}\n${when(ev.date, ev.time)} → ${when(a.date, a.time)}${a.location ? `\n📍 ${a.location}` : ''}\n${quote}`,
          { op: 'patch', taskId: ev.id, patch, reply: `🔁 « ${ev.title} » : nouveau créneau ${when(a.date, a.time)}.` },
          '🔁 Déplacer dans l’agenda',
          link,
        );
      }
    }
    if (alreadyIn(events, a)) return { sent: false, already: true };
    const ev = {
      id: `mail-${String(m.id).replace(/[^A-Za-z0-9_-]/g, '')}`,
      kind: 'event',
      title: apptTitle(a),
      priority: 'should',
      date: a.date,
      ...(a.time ? { time: a.time } : {}),
      ...(a.location ? { location: a.location } : {}),
      description: `${m.subject || ''}${link ? `\n${link}` : ''}`.trim(),
      subtasks: [],
      status: 'todo',
    };
    return this.propose(
      chat,
      key,
      `📅 ${a.action === 'change' ? 'Nouveau créneau' : 'Rendez-vous repéré'} : ${a.who}, ${when(a.date, a.time)}${a.location ? `\n📍 ${a.location}` : ''}\n${quote}`,
      { task: ev },
      '➕ Ajouter à l’agenda',
      link,
    );
  }

  async onMail(m: { id?: string; from?: string; subject?: string; snippet?: string; link?: string }) {
    const chat = this.chat();
    const { active, rules, bills, appts, apptRules } = this.mailRules();
    if (!chat || !m.id || !m.from) return { sent: false };
    const prefs = this.prefs();
    const today = localNow(Date.now(), prefs.tz).date;
    const excluded = mailExcluded(rules, m.from, m.subject || '');
    const appt = appts && !excluded ? detectAppointment(m.from, m.subject || '', m.snippet || '', today, apptRules) : null;
    if (appt) return this.onAppointment(chat, m, appt, today);
    const bill = bills && !excluded ? detectBill(m.from, m.subject || '', m.snippet || '', today) : null;
    if (bill) return this.onBill(chat, m, bill, today);
    if (!active || !mailMatches(rules, m.from, m.subject || '')) return { sent: false };
    const key = `mail:${m.id}`;
    if (this.sql.exec('SELECT 1 FROM sent WHERE key = ?', key).toArray().length) return { sent: false };
    const { name, address } = parseFrom(m.from);
    const text = `✉️ E-mail important · ${name || address}${name ? ` (${address})` : ''}\n${m.subject || '(sans objet)'}${m.snippet ? `\n\n${m.snippet.slice(0, 200)}${m.snippet.length > 200 ? '…' : ''}` : ''}`;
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
  async onProactiveButton(a: string, s: { data: string | null; text: string }, i: number): Promise<string> {
    const data = JSON.parse(s.data || 'null');
    if (a === 'i') return '👌 Ignoré.';
    if (a === 'p') {
      const sug = (data as Suggestion[])?.[i];
      if (!sug) return 'Suggestion expirée.';
      const today = localNow(Date.now(), this.prefs().tz).date;
      return this.changeTask(sug.taskId, Date.now(), () => ({ patch: { date: sug.date }, reply: `📅 « ${sug.title} » est planifiée ${frDay(sug.date, today)}.` }));
    }
    if (data?.op === 'patch') {
      const patch = { ...data.patch, ...(data.patch.outcome ? { outcomeAt: Date.now() } : {}) };
      return this.changeTask(data.taskId, Date.now(), () => ({ patch, reply: data.reply }));
    }
    // b : créer la tâche ou le rendez-vous proposé (id déterministe : un double appui ne crée pas de doublon).
    const fs = this.fs();
    const t: Task = data.task;
    if (await fs.get('tasks', t.id)) return '✅ Déjà dans ton planner.';
    const now = Date.now();
    const base = { ...t, createdAt: now, updatedAt: now };
    const rec = stampRecord(base, Object.keys(base), now);
    await fs.put('tasks', rec, null);
    this.store({ name: fs.docName('tasks', rec.id), table: 'tasks', record: rec, updateTime: '' });
    const day = frDay(t.date!, localNow(now, this.prefs().tz).date);
    return t.kind === 'event' ? `✅ Ajouté à ton agenda : « ${t.title} », ${day}${t.time ? ` à ${frTime(t.time)}` : ''}.` : `✅ Ajouté au planner : « ${t.title} », ${day}.`;
  }

  /** « Plus jamais de cet expéditeur » : ajoute une exclusion aux règles, dans les réglages de l'app. */
  async muteSender(address: string): Promise<string> {
    // L'adresse vient d'un en-tête « De » qu'un expéditeur peut maquiller : seule une adresse complète est acceptée.
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(address)) return 'Adresse d’expéditeur illisible : ajoute l’exclusion dans les Paramètres.';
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
        if (conflict(err)) continue;
        throw err;
      }
      this.store({ ...doc, record: rec });
      return `🔕 C'est noté : plus d'alerte pour ${address}. Tu peux changer ça dans les Paramètres.`;
    }
    return 'Réessaie dans un instant.';
  }

  // ---------- écriture générique d'un enregistrement (comme un appareil de plus) ----------
  /** `mk` reçoit la version actuelle (ou null) et renvoie le nouvel enregistrement complet, ou null s'il n'y a rien à changer. */
  async editRecord(table: string, id: string, mk: (cur: any | null, t: number) => any | null): Promise<any | null> {
    const fs = this.fs();
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await fs.get(table, id);
      const t = Date.now();
      const rec = mk(doc ? doc.record : null, t);
      if (!rec) return doc?.record ?? null;
      try {
        await fs.put(table, rec, doc);
      } catch (err: any) {
        if (conflict(err)) continue;
        throw err;
      }
      this.store({ name: fs.docName(table, id), table, record: rec, updateTime: '' });
      return rec;
    }
    throw new Error('Enregistrement modifié pendant l’écriture, réessaie.');
  }
  /** Journal d'un jour : même logique que saveLog() dans l'app (une journée nouvelle ne crée que les champs saisis). */
  changeLog(date: string, fn: (cur: DayLog) => Partial<DayLog>) {
    return this.editRecord('daylogs', date, (cur, t) => {
      const live: DayLog = cur && !cur.deleted ? cur : ({ id: date, date, items: [] } as any);
      const p = fn(live);
      if (!cur) return materializeRecord({ id: date, date, items: [] } as any, p as any, t);
      if (cur.deleted) return patchRecord(cur, { items: [], ...p, deleted: undefined } as any, t).record;
      const r = patchRecord(cur, p as any, t);
      return r.changed ? r.record : null;
    });
  }

  // ---------- bilan du soir ----------
  logLite(date: string): LogLite | undefined {
    const r = this.sql.exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'daylogs' AND id = ?", date).toArray()[0];
    return r ? JSON.parse(r.json) : undefined;
  }
  trackersLite(): TrackerLite[] {
    return this.sql.exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'trackers'").toArray().map((r) => JSON.parse(r.json));
  }
  eveningKeyboard(n: number, options: string[], checked: string[]) {
    const names = new Map(this.trackersLite().map((t) => [t.id, t.name]));
    const rows: Button[][] = [];
    options.forEach((id, i) => {
      const b = { text: `${checked.includes(id) ? '✅' : '▫️'} ${names.get(id) || id}`, callback_data: `j:${n}:${i}` };
      if (i % 2 === 0) rows.push([b]);
      else rows[rows.length - 1].push(b);
    });
    rows.push([{ text: 'Suivant →', callback_data: `k:${n}:0` }]);
    return rows;
  }
  async sendEvening(chat: number, today: string, key: string) {
    const recent = this.sql
      .exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'daylogs' AND date BETWEEN ? AND ?", isoAdd(today, -30), isoAdd(today, -1))
      .toArray()
      .map((r) => JSON.parse(r.json) as LogLite);
    const options = eveningOptions(this.trackersLite(), recent);
    if (!options.length) return false;
    const text = "🌙 Bonsoir ! Es-tu sortie aujourd'hui ? As-tu vu du monde ?\nTouche ce que tu as fait, je le note dans ton journal.";
    const n = this.sql.exec<{ n: number }>('INSERT INTO sent (key, at, date, open, text, data) VALUES (?, ?, ?, 0, ?, ?) RETURNING n', key, Date.now(), today, text, JSON.stringify({ date: today, options })).one().n;
    try {
      const msg = await sendMessage(this.env, chat, text, this.eveningKeyboard(n, options, this.logLite(today)?.items || []));
      this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
    } catch (err) {
      this.sql.exec('DELETE FROM sent WHERE n = ?', n);
      throw err;
    }
    return true;
  }

  // ---------- paiements Apple Pay (Raccourci iPhone) ----------
  payKey(create = false) {
    let k = this.get('paykey');
    if (!k && create) {
      k = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
      this.set('paykey', k);
    }
    return k;
  }
  categories() {
    return this.sql
      .exec<{ json: string }>("SELECT json FROM recs WHERE tbl = 'budgetCategories'")
      .toArray()
      .map((r) => JSON.parse(r.json) as { id: string; name: string; kind: string; order: number; deleted?: boolean })
      .filter((c) => !c.deleted)
      .sort((a, b) => a.order - b.order);
  }
  async onPay(body: any) {
    const amount = parseAmount(body?.amount);
    const merchant = String(body?.merchant || body?.name || '').trim().slice(0, 80) || 'Paiement';
    if (!amount) throw new HttpError(400, 'Montant illisible');
    await this.pull().catch(() => {});
    const prefs = this.prefs();
    const now = Date.now();
    const today = localNow(now, prefs.tz).date;
    const cats = this.categories();
    const cat = guessCategory(merchant, cats);
    // Le Raccourci peut renvoyer le même paiement (réseau coupé, nouvel essai) : même marchand et même montant
    // dans les 3 minutes = même dépense. Au-delà, c'est un nouveau paiement.
    const recent: { k: string; at: number; id: string }[] = JSON.parse(this.get('lastpays') || '[]').filter((p: any) => now - p.at < 3 * 60 * 1000);
    const k = `${merchant.toLowerCase()}|${amount}`;
    const id = recent.find((p) => p.k === k)?.id || payId(merchant, amount, now);
    this.set('lastpays', JSON.stringify([...recent.filter((p) => p.k !== k), { k, at: now, id }].slice(-20)));
    const rec = await this.editRecord('expenses', id, (cur, t) => {
      if (cur) return null;
      const base = { id, amount, date: today, budgetCategoryId: cat, note: `${merchant} · Apple Pay`, createdAt: t, updatedAt: t };
      return stampRecord(base as any, Object.keys(base), t);
    });
    const catName = cats.find((c) => c.id === rec.budgetCategoryId)?.name || 'Autres';
    const chat = this.chat();
    if (chat && prefs.payNotify && !prefs.paused && !this.sql.exec('SELECT 1 FROM sent WHERE key = ?', `pay:${id}`).toArray().length) {
      const choices = cats.filter((c) => c.kind === 'variable' && c.id !== rec.budgetCategoryId).slice(0, 6);
      const text = `💳 ${eur(amount)} chez ${merchant}\nAjouté à ton budget : ${catName}.`;
      const n = this.sql.exec<{ n: number }>('INSERT INTO sent (key, at, open, text, data) VALUES (?, ?, 0, ?, ?) RETURNING n', `pay:${id}`, now, text, JSON.stringify({ expenseId: id, cats: choices.map((c) => c.id), names: choices.map((c) => c.name) })).one().n;
      const rows: Button[][] = [];
      choices.forEach((c, i) => {
        const b = { text: c.name, callback_data: `c:${n}:${i}` };
        if (i % 3 === 0) rows.push([b]);
        else rows[rows.length - 1].push(b);
      });
      rows.push([{ text: '🗑 Retirer du budget', callback_data: `z:${n}:0` }]);
      const msg = await sendMessage(this.env, chat, text, rows).catch(() => null);
      if (msg) this.sql.exec('UPDATE sent SET msg = ? WHERE n = ?', msg.message_id, n);
    }
    return { ok: true, amount, merchant, category: catName };
  }

  // ---------- boutons du bilan du soir et des paiements ----------
  async onButton(a: string, n: number, i: number, s: { data: string | null; text: string }, q: any, chat: number) {
    const data = JSON.parse(s.data || '{}');
    const answer = (text: string) => tg(this.env, 'answerCallbackQuery', { callback_query_id: q.id, text });
    const edit = (text: string, keyboard?: Button[][]) => tg(this.env, 'editMessageText', { chat_id: chat, message_id: q.message.message_id, text, reply_markup: { inline_keyboard: keyboard || [] } }).catch(() => {});
    const names = new Map(this.trackersLite().map((t) => [t.id, t.name]));
    if (a === 'j') {
      const id = data.options?.[i];
      if (!id) return answer('Expiré.');
      const rec = await this.changeLog(data.date, (cur) => (cur.items.some((x) => x.trackerId === id) ? { items: cur.items.filter((x) => x.trackerId !== id) } : { items: [...cur.items, { trackerId: id }] }));
      const checked = ((rec?.items || []) as { trackerId: string }[]).map((x) => x.trackerId);
      await answer(checked.includes(id) ? `✅ ${names.get(id)}` : `Retiré : ${names.get(id)}`);
      await tg(this.env, 'editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: this.eveningKeyboard(n, data.options, checked) } }).catch(() => {});
      return;
    }
    if (a === 'k' || a === 'm') {
      if (a === 'm') {
        await this.changeLog(data.date, () => ({ mood: i }));
        await answer('Noté 🌙');
      }
      const doc = await this.fs().get('daylogs', data.date);
      const log = doc && !doc.record.deleted ? doc.record : { items: [] };
      if (a === 'k' && !log.mood) {
        await answer('Et ton humeur ?');
        await edit('🌙 Et ta journée, comment était-elle ?', [MOOD_BUTTONS.map((b) => ({ text: b.label, callback_data: `m:${n}:${b.value}` }))]);
        return;
      }
      if (a === 'k') await answer('Merci 🌙');
      const done = (log.items as { trackerId: string }[]).map((x) => names.get(x.trackerId)).filter(Boolean);
      const mood = MOOD_BUTTONS.find((b) => b.value === log.mood)?.label;
      await edit(`🌙 Merci ! C'est noté dans ton journal${done.length ? ` : ${done.join(', ')}` : ''}${mood ? ` · humeur ${mood}` : ''}.`);
      return;
    }
    if (a === 'c') {
      const cat = data.cats?.[i];
      if (!cat) return answer('Expiré.');
      await this.editRecord('expenses', data.expenseId, (cur, t) => (cur && !cur.deleted ? patchRecord(cur, { budgetCategoryId: cat }, t).record : null));
      await answer(`Classé : ${data.names[i]}`);
      await edit(`${s.text.split('\n')[0]}\nDans ton budget : ${data.names[i]}.`);
      return;
    }
    if (a === 'z') {
      await this.editRecord('expenses', data.expenseId, (cur, t) => (cur && !cur.deleted ? patchRecord(cur, { deleted: true }, t).record : null));
      await answer('Retiré du budget');
      await edit(`${s.text.split('\n')[0]}\n🗑 Retiré de ton budget.`);
    }
  }

  // ---------- API pour l'app ----------
  async auth(idToken: string) {
    if (!idToken) throw new HttpError(401, 'Connecte-toi d’abord à la synchronisation');
    const u = await lookupUser(this.env, idToken).catch(() => {
      throw new HttpError(401, 'Connexion expirée : reconnecte-toi à la synchronisation');
    });
    // Fermé par défaut : seul le compte désigné à l'installation (secret OWNER_EMAIL) peut connecter l'assistant.
    const email = (this.env.OWNER_EMAIL || '').trim().toLowerCase();
    if (this.env.OWNER_UID ? this.env.OWNER_UID !== u.uid : email ? (u.email || '').toLowerCase() !== email : true)
      throw new HttpError(403, this.env.OWNER_UID || email ? 'Ce compte Life Planner n’est pas celui autorisé pour cet assistant.' : 'Assistant pas encore configuré : ajoute le secret OWNER_EMAIL (ton e-mail de synchronisation) puis relance le déploiement.');
    if (this.get('uid') && this.get('uid') !== u.uid && this.get('refresh')) throw new HttpError(403, 'Cet assistant est déjà associé à un autre compte Life Planner.');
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
      await sendMessage(this.env, chat, `👋 Message test du Life Planner : tout fonctionne !\n\nVoici à quoi ressemblera ton récap de ${frTime(prefs.recapTime)} :\n${recapText(this.tasksAround(today), this.log(today), today)}${prefs.paused ? '\n\n⏸ Les messages sont suspendus en ce moment.' : ''}`);
      return { ok: true };
    }
    if (path === 'mailkey' || path === 'paykey') {
      const k = path === 'mailkey' ? 'mailkey' : 'paykey';
      if (body.rotate) this.set(k, null);
      return { key: path === 'mailkey' ? this.mailKey(true) : this.payKey(true) };
    }
    if (path === 'unlink') {
      for (const k of ['chat', 'chatName', 'refresh', 'idtoken', 'idexp', 'linkcode', 'mailkey', 'paykey']) this.set(k, null);
      // On garde la trace des messages déjà envoyés (sans leur texte) pour ne pas tout renvoyer en cas de reconnexion,
      // et on efface la copie des données du planner.
      this.sql.exec('UPDATE sent SET text = NULL, data = NULL, open = 0');
      this.sql.exec('DELETE FROM recs');
      for (const k of ['cursor', 'scan', 'mirror']) this.set(k, null);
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
        if (!k || !safeEqual(req.headers.get('x-mail-key') || '', k)) return Response.json({ error: 'Clé invalide' }, { status: 403 });
        if (url.pathname === '/mail/rules') {
          await this.pull().catch(() => {});
          return Response.json(this.mailRules());
        }
        return Response.json(await this.onMail(await req.json()));
      }
      if (url.pathname === '/pay') {
        const k = this.payKey();
        if (!k || !safeEqual(req.headers.get('x-pay-key') || '', k)) return Response.json({ error: 'Clé invalide' }, { status: 403 });
        return Response.json(await this.onPay(await req.json().catch(() => ({}))));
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

/** Comparaison de secrets en temps constant. */
function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  return crypto.subtle.timingSafeEqual(x, y);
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
      if (!safeEqual(req.headers.get('x-telegram-bot-api-secret-token') || '', await webhookSecret(env.TELEGRAM_BOT_TOKEN))) return new Response('forbidden', { status: 403 });
      // Toujours répondre 200 à Telegram (sinon il renvoie la même mise à jour en boucle).
      const r = await stub(env).fetch('https://do/telegram', { method: 'POST', body: await req.text() });
      return new Response(r.ok ? 'ok' : 'ignored');
    }
    if (url.pathname.startsWith('/api/')) {
      const h = cors(req, env);
      if (req.method === 'OPTIONS') return new Response(null, { status: h['access-control-allow-origin'] ? 204 : 403, headers: h });
      if (req.method !== 'POST' || !h['access-control-allow-origin']) return Response.json({ error: 'Origine non autorisée' }, { status: 403, headers: h });
      const text = await req.text();
      // Rejet avant le Durable Object : pas de jeton, pas de travail (protège le quota gratuit).
      if (text.length > 20_000 || !/"idToken"\s*:\s*"[\w.-]{100,}"/.test(text)) return Response.json({ error: 'Connecte-toi d’abord à la synchronisation' }, { status: 401, headers: h });
      const r = await stub(env).fetch(`https://do${url.pathname}?origin=${encodeURIComponent(url.origin)}`, { method: 'POST', body: text });
      return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', ...h } });
    }
    const payPath = /^\/pay(?:\/([0-9a-f]{48}))?$/.exec(url.pathname);
    if (payPath && req.method === 'POST') {
      // Appelé par le Raccourci iPhone à chaque paiement Apple Pay, protégé par sa clé (dans l'adresse ou en en-tête).
      const key = payPath[1] || req.headers.get('x-pay-key') || '';
      if (!/^[0-9a-f]{48}$/.test(key)) return Response.json({ error: 'Clé invalide' }, { status: 403 });
      return stub(env).fetch('https://do/pay', { method: 'POST', headers: { 'x-pay-key': key }, body: (await req.text()).slice(0, 5000) });
    }
    if (url.pathname === '/mail' || url.pathname === '/mail/rules') {
      // Appelé par le script Gmail (serveurs Google), protégé par la clé propre à l'assistant.
      if (!/^[0-9a-f]{48}$/.test(req.headers.get('x-mail-key') || '')) return Response.json({ error: 'Clé invalide' }, { status: 403 });
      return stub(env).fetch(`https://do${url.pathname}`, { method: req.method, headers: { 'x-mail-key': req.headers.get('x-mail-key') || '' }, body: req.method === 'POST' ? await req.text() : undefined });
    }
    if (url.pathname === '/') return new Response('Assistant Life Planner : en ligne ✓', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(stub(env).fetch('https://do/tick').then((r) => r.text()));
  },
} satisfies ExportedHandler<Env>;
