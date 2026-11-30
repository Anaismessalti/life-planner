// Logique pure de l'assistant : quels messages envoyer, avec quel texte, et comment une réponse modifie la tâche.
import type { DayLog, Task } from '../../src/db/types';
import { expandTasks, isClosed, isMultiDay, type TaskView } from '../../src/lib/expand';
import { absMin, frDay, frTime, fromDayNum, isoAdd, localNow, toHHmm, toMin } from './time';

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
export const windowOf = (today: string) => ({ from: isoAdd(today, -1), to: isoAdd(today, 2) });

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
  lines.push(ev.length ? `Aujourd'hui, tu as ${list(ev)}.` : "Aujourd'hui, aucun rendez-vous.");
  if (stays.length) lines.push(`Toujours en cours : ${list(stays.map((t) => t.title))}.`);
  if (prios.length) lines.push(prios.length === 1 ? `Ta priorité : ${prios[0].title}.` : `Tes priorités : ${list(prios.slice(0, 3).map((t) => t.title))}.`);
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
  if (action === 'tomorrow') return { date: isoAdd(today, 1) };
  // Dans 1 h : la tâche passe dans une heure, avec un rappel à l'heure.
  const at = absMin(today, min) + 60;
  const patch: Partial<Task> = { date: fromDayNum(Math.floor(at / 1440)), time: toHHmm(at % 1440) };
  if ((reminderOffset(t, prefs) ?? 0) !== 0) patch.remindBefore = 0;
  else if (t.remindBefore === undefined && t.priority !== 'must') patch.remindBefore = 0;
  return patch;
}

export function actionReply(action: Action, patch: Partial<Task>, today: string) {
  if (action === 'done') return '✅ Fait, cochée dans ton planner.';
  if (action === 'tomorrow') return '📆 Reportée à demain.';
  return `⏳ Je te le rappelle à ${frTime(patch.time!)}${patch.date !== today ? ' (demain)' : ''}.`;
}
