// Logique pure de l'assistant : quels messages envoyer, avec quel texte, et comment une réponse modifie la tâche.
import type { DayLog, Task } from '../../src/db/types';
import { expandTasks, isClosed, isMultiDay, type TaskView } from '../../src/lib/expand';
import { absMin, frDate, frDay, frTime, fromDayNum, isoAdd, localNow, toHHmm, toMin } from './time';

export type { AssistantPrefs } from '../../src/lib/assistantPrefs';
import { DEFAULT_ASSISTANT_PREFS as DEFAULT_PREFS, assistantPrefsOf as prefsOf, type AssistantPrefs } from '../../src/lib/assistantPrefs';
export { DEFAULT_PREFS, prefsOf };

/** Un rappel manqué (serveur indisponible quelques minutes) est encore envoyé pendant ce délai, jamais au-delà. */
export const CATCH_UP_MIN = 20;
export const RECAP_CATCH_UP_MIN = 90;

export type Outgoing =
  | { kind: 'recap'; key: string; date: string; text: string }
  | { kind: 'event' | 'task'; key: string; task: TaskView; date: string; text: string };

/** Délai du rappel en minutes avant l'heure, ou null s'il n'y a pas de rappel (mêmes règles que les notifications de l'app). */
export function reminderOffset(t: Task, prefs: AssistantPrefs): number | null {
  if (!t.time || t.remindBefore === -1) return null;
  if (t.kind === 'event') return t.remindBefore ?? prefs.eventsBefore;
  if (t.remindBefore !== undefined) return t.remindBefore;
  return t.priority === 'must' ? 0 : null;
}

/** Fenêtre de dates à charger pour calculer les rappels (un rappel « la veille » regarde le lendemain). */
export const windowOf = (today: string) => ({ from: isoAdd(today, -1), to: isoAdd(today, 8) });

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} et ${xs[xs.length - 1]}`);
function delay(min: number) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

export function recapText(tasks: Task[], log: DayLog | undefined, today: string): string {
  const day = expandTasks(tasks, today, today);
  const events = day.filter((t) => t.kind === 'event' && !t.outcome && (t.date === today || !isMultiDay(t)));
  const stays = day.filter((t) => t.kind === 'event' && !t.outcome && isMultiDay(t) && t.date !== today);
  const open = day.filter((t) => t.kind === 'task' && !isClosed(t));
  const ess = (log?.essentials || []).map((id) => open.find((t) => t.id === id)).filter((t): t is TaskView => !!t);
  const prios = ess.length ? ess : open.filter((t) => t.priority === 'must');
  const lines: string[] = [];
  const ev = events.map((t) => (t.time ? `${t.title} à ${frTime(t.time)}` : t.title));
  lines.push(ev.length ? `☀️ Bonjour ! Aujourd'hui, tu as ${list(ev)}.` : "☀️ Bonjour ! Aujourd'hui, aucun rendez-vous.");
  if (stays.length) lines.push(`Toujours en cours : ${list(stays.map((t) => t.title))}.`);
  if (prios.length) lines.push(prios.length === 1 ? `Ta priorité : ${prios[0].title}.` : `Tes priorités : ${list(prios.slice(0, 3).map((t) => t.title))}.`);
  lines.push(...dueLines(tasks, today));
  const rest = open.length - Math.min(prios.length, 3);
  if (rest > 0) {
    const s = rest > 1 ? 's' : '';
    lines.push(prios.length ? `Et ${rest} autre${s} tâche${s} au programme.` : `${rest} tâche${s} au programme.`);
  }
  return lines.join(' ');
}

export function eventText(t: TaskView, off: number, today: string) {
  const when = `${frDay(t.date!, today)} à ${frTime(t.time!)}`;
  const soon = off > 0 && off < 1440 ? ` (dans ${delay(off)})` : '';
  return `📅 Rappel : ${t.title}, ${when}${soon}.${t.location ? `\n📍 ${t.location}` : ''}`;
}
export function taskText(t: TaskView, today: string) {
  return `⏰ ${t.title}\n${t.date === today ? "Prévu aujourd'hui" : `Prévu ${frDay(t.date!, today)}`} à ${frTime(t.time!)}.`;
}

/** Messages à envoyer maintenant. `sent` contient les clés déjà envoyées : chaque rappel ne part qu'une fois. */
export function planMessages(tasks: Task[], todayLog: DayLog | undefined, prefs: AssistantPrefs, nowMs: number, sent: (key: string) => boolean): Outgoing[] {
  if (prefs.paused) return [];
  const { date: today, min } = localNow(nowMs, prefs.tz);
  const now = absMin(today, min);
  const out: Outgoing[] = [];
  const { from, to } = windowOf(today);
  for (const t of expandTasks(tasks, from, to)) {
    if (isClosed(t) || !t.date) continue;
    const off = reminderOffset(t, prefs);
    if (off === null) continue;
    const at = absMin(t.date, toMin(t.time!)) - off;
    if (now < at || now > at + CATCH_UP_MIN) continue;
    // La clé change si le rendez-vous est décalé (date, heure, délai) : le nouveau rappel part à la nouvelle heure.
    const key = `${t.kind}:${t.id}:${t.date}:${t.time}:${off}`;
    if (sent(key)) continue;
    out.push({ kind: t.kind, key, task: t, date: t.date, text: t.kind === 'event' ? eventText(t, off, today) : taskText(t, today) });
  }
  const r = toMin(prefs.recapTime || '08:00');
  if (prefs.recap && min >= r && min <= r + RECAP_CATCH_UP_MIN && !sent(`recap:${today}`)) {
    out.unshift({ kind: 'recap', key: `recap:${today}`, date: today, text: recapText(tasks, todayLog, today) });
  }
  return out;
}

export type Action = 'done' | 'hour' | 'tomorrow';

/** Modification de la tâche correspondant au bouton choisi sur Telegram. */
export function actionPatch(action: Action, t: Task, prefs: AssistantPrefs, nowMs: number): Partial<Task> {
  const { date: today, min } = localNow(nowMs, prefs.tz);
  if (action === 'done') return { status: 'done', doneAt: nowMs };
  // Demain : le jour qui suit la tâche (une tâche de demain rappelée la veille passe à après-demain).
  if (action === 'tomorrow') return { date: isoAdd(t.date && t.date > today ? t.date : today, 1) };
  // Dans 1 h : la tâche passe dans une heure, avec un rappel à l'heure.
  const at = absMin(today, min) + 60;
  const patch: Partial<Task> = { date: fromDayNum(Math.floor(at / 1440)), time: toHHmm(at % 1440) };
  if ((reminderOffset(t, prefs) ?? 0) !== 0) patch.remindBefore = 0;
  else if (t.remindBefore === undefined && t.priority !== 'must') patch.remindBefore = 0;
  return patch;
}

/**
 * « Dans 1 h » sur un rappel envoyé en avance (la veille, 1 h avant…) : la tâche commence dans plus d'une heure,
 * on ne la déplace pas, on renvoie seulement le rappel dans une heure. Renvoie l'heure du nouveau rappel (minute absolue).
 */
export function snoozeAt(t: Task, prefs: AssistantPrefs, nowMs: number): number | null {
  if (!t.date || !t.time) return null;
  const { date: today, min } = localNow(nowMs, prefs.tz);
  const at = absMin(today, min) + 60;
  return absMin(t.date, toMin(t.time)) > at ? at : null;
}
export const snoozeReply = (at: number, today: string) =>
  `⏳ Je te le rappelle à ${frTime(toHHmm(at % 1440))}${fromDayNum(Math.floor(at / 1440)) !== today ? ' (demain)' : ''}, sans changer la tâche.`;

export function actionReply(action: Action, patch: Partial<Task>, today: string) {
  if (action === 'done') return '✅ C’est fait, tâche cochée dans ton planner.';
  if (action === 'tomorrow') return patch.date === isoAdd(today, 1) ? '📆 Reportée à demain.' : `📆 Reportée au ${frDate(patch.date!)}.`;
  return `⏳ Je te le rappelle à ${frTime(patch.time!)}${patch.date !== today ? ' (demain)' : ''}.`;
}

// ---------- proactif : plan de la semaine, point de mi-journée ----------

export interface Suggestion {
  taskId: string;
  title: string;
  date: string;
}
export type Proactive = { kind: 'week' | 'midday'; key: string; date: string; text: string; suggestions: Suggestion[] };

const DAY_START = 9 * 60;
const DAY_END = 20 * 60;
const SHORT_DAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const shortDay = (d: string) => `${SHORT_DAYS[dow(d)]} ${Number(d.slice(8, 10))}`;
const PRIO = { must: 0, should: 1, could: 2 } as const;

/** Minutes libres entre `from` et 20 h, en dehors des rendez-vous à heure fixe. */
export function freeMinutes(dayItems: Task[], from = DAY_START): number {
  const busy = dayItems
    .filter((t) => t.kind === 'event' && t.time && !t.outcome && !isMultiDay(t))
    .map((t) => [toMin(t.time!), toMin(t.time!) + (t.duration || 60)] as const)
    .sort((a, b) => a[0] - b[0]);
  let free = 0;
  let cur = Math.max(from, DAY_START);
  for (const [s, e] of busy) {
    if (s > cur) free += Math.min(s, DAY_END) - cur;
    cur = Math.max(cur, e);
    if (cur >= DAY_END) break;
  }
  if (cur < DAY_END) free += DAY_END - cur;
  return Math.max(0, free);
}

/** Tâches « à caser » : sans date (Plus tard) ou en retard, encore à faire, les plus importantes d'abord. */
export function candidates(tasks: Task[], today: string): Task[] {
  return tasks
    .filter((t) => !t.deleted && t.kind === 'task' && !isClosed(t) && !(t.recurrence && !t.seriesId) && (!t.date || t.date < today))
    .sort((a, b) => PRIO[a.priority] - PRIO[b.priority] || (a.dueDate || '9').localeCompare(b.dueDate || '9') || a.createdAt - b.createdAt);
}

export function weekPlan(tasks: Task[], today: string): Proactive {
  const from = isoAdd(today, 1);
  const to = isoAdd(today, 7);
  const items = expandTasks(tasks, from, to);
  const days: string[] = [];
  for (let i = 1; i <= 7; i++) days.push(isoAdd(today, i));
  const lines: string[] = [`🗓 Ta semaine, du ${frDate(from)} au ${frDate(to)}`];
  const load = new Map<string, number>();
  for (const d of days) {
    const dayItems = items.filter((t) => t.date === d || (isMultiDay(t) && t.date! <= d && d <= t.endDate!));
    const ev = dayItems.filter((t) => t.kind === 'event' && !t.outcome);
    const tk = dayItems.filter((t) => t.kind === 'task' && !isClosed(t));
    load.set(d, ev.length * 2 + tk.length + (DAY_END - DAY_START - freeMinutes(dayItems)) / 120);
    if (!ev.length && !tk.length) continue;
    const parts = ev.map((t) => (t.time ? `${t.title} ${frTime(t.time)}` : t.title));
    if (tk.length) parts.push(`${tk.length} tâche${tk.length > 1 ? 's' : ''}`);
    lines.push(`• ${shortDay(d)} : ${parts.join(', ')}`);
  }
  if (lines.length === 1) lines.push('Rien de prévu pour l’instant : une semaine à remplir comme tu veux.');
  const dues = tasks.filter((t) => !t.deleted && !isClosed(t) && t.dueDate && t.dueDate > today && t.dueDate <= to).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  if (dues.length) lines.push('', `⏳ Échéances : ${dues.slice(0, 5).map((t) => `${t.title} (${shortDay(t.dueDate!)})`).join(', ')}`);
  const light = [...days].sort((a, b) => load.get(a)! - load.get(b)! || a.localeCompare(b));
  lines.push(`🌿 Tes jours les plus légers : ${list(light.slice(0, 2).map((d) => frDay(d, today)))}.`);
  // Jusqu'à 3 tâches à caser, chacune proposée sur un jour léger (avant son échéance s'il y en a une).
  const suggestions: Suggestion[] = [];
  const used = new Map<string, number>();
  for (const t of candidates(tasks, today).slice(0, 3)) {
    const ok = light.filter((d) => !t.dueDate || d <= t.dueDate);
    const pick = (ok.length ? ok : light).sort((a, b) => (used.get(a) || 0) - (used.get(b) || 0) || load.get(a)! - load.get(b)!)[0];
    used.set(pick, (used.get(pick) || 0) + 1);
    suggestions.push({ taskId: t.id, title: t.title, date: pick });
  }
  if (suggestions.length) lines.push('', '💡 À caser cette semaine (touche pour planifier) :', ...suggestions.map((s) => `• ${s.title} → ${frDay(s.date, today)}`));
  return { kind: 'week', key: `week:${today}`, date: today, text: lines.join('\n'), suggestions };
}

export function middayCheck(tasks: Task[], log: DayLog | undefined, today: string, nowMin: number): Proactive | null {
  const day = expandTasks(tasks, today, today);
  const open = day.filter((t) => t.kind === 'task' && !isClosed(t));
  const ess = (log?.essentials || []).map((id) => open.find((t) => t.id === id)).filter((t): t is TaskView => !!t);
  const prios = ess.length ? ess : open.filter((t) => t.priority === 'must');
  const free = freeMinutes(day, nowMin);
  const lines: string[] = [];
  if (prios.length) lines.push(`☀️ Point de mi-journée : il te reste ${list(prios.map((t) => t.title))}.`);
  else if (open.length) lines.push(`☀️ Point de mi-journée : ${open.length} tâche${open.length > 1 ? 's' : ''} encore au programme.`);
  else if (day.some((t) => t.kind === 'task')) lines.push('☀️ Point de mi-journée : tout est coché, bravo 🎉');
  const suggestions: Suggestion[] = [];
  // Journée légère : on propose de la compléter avec des tâches « Plus tard » ou en retard.
  if (open.length < 3 && free >= 120) {
    for (const t of candidates(tasks, today).slice(0, 2)) suggestions.push({ taskId: t.id, title: t.title, date: today });
    if (suggestions.length) {
      const h = Math.floor(free / 60);
      lines.push(`Tu as environ ${h} h de libre d'ici ce soir. Envie d'avancer sur :`, ...suggestions.map((s) => `• ${s.title}`));
    }
  }
  if (!lines.length) return null;
  return { kind: 'midday', key: `midday:${today}`, date: today, text: lines.join('\n'), suggestions };
}

/** Échéances d'aujourd'hui et de demain, pour le récap du matin. */
export function dueLines(tasks: Task[], today: string): string[] {
  const tomorrow = isoAdd(today, 1);
  const dues = tasks.filter((t) => !t.deleted && !isClosed(t) && (t.dueDate === today || t.dueDate === tomorrow));
  return dues.map((t) => `⏳ Échéance ${t.dueDate === today ? "aujourd'hui" : 'demain'} : ${t.title}.`);
}

export function proactiveMessages(tasks: Task[], log: DayLog | undefined, prefs: AssistantPrefs, nowMs: number, sent: (key: string) => boolean): Proactive[] {
  if (prefs.paused) return [];
  const { date: today, min } = localNow(nowMs, prefs.tz);
  const out: Proactive[] = [];
  const w = toMin(prefs.weeklyTime || '19:00');
  if (prefs.weekly && dow(today) === 0 && min >= w && min <= w + RECAP_CATCH_UP_MIN && !sent(`week:${today}`)) out.push(weekPlan(tasks, today));
  const m = toMin(prefs.middayTime || '13:00');
  if (prefs.midday && min >= m && min <= m + RECAP_CATCH_UP_MIN && !sent(`midday:${today}`)) {
    const p = middayCheck(tasks, log, today, min);
    if (p) out.push(p);
  }
  return out;
}
