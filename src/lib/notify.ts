import { db, getMeta, getSetting, setMeta, setSetting } from '../db/db';
import type { ISODate } from '../db/types';
import { addDays, fromISO, timeToMin, toISO, weekday } from './dates';
import { eur, financeOccurrencesIn } from './finance';
import { normalizePrayer, PRAYERS, prayerDates } from './prayer';
import { expandTasks, isClosed } from './tasks';

export interface NotifPrefs {
  enabled: boolean;
  events: boolean;
  eventsBefore: number;
  priority: boolean;
  deadlines: boolean;
  payments: boolean;
  daily: boolean;
  dailyTime: string;
  evening: boolean;
  eveningTime: string;
  weekly: boolean;
  prayers: boolean;
  /** Minutes avant l'heure de la prière (0 = à l'heure). */
  prayersBefore: number;
}
export const DEFAULT_PREFS: NotifPrefs = {
  enabled: false,
  events: true,
  eventsBefore: 30,
  priority: true,
  deadlines: true,
  payments: true,
  daily: true,
  dailyTime: '08:00',
  evening: true,
  eveningTime: '21:00',
  weekly: true,
  prayers: true,
  prayersBefore: 0,
};

export const notifSupported = () => typeof window !== 'undefined' && 'Notification' in window;
/** Réglages partagés entre les appareils (synchronisés), avec reprise de l'ancien réglage propre à l'appareil. */
export const getPrefs = async (): Promise<NotifPrefs> => {
  const shared = await getSetting<Partial<NotifPrefs> | null>('notifPrefs', null);
  return { ...DEFAULT_PREFS, ...(shared ?? (await getMeta<Partial<NotifPrefs>>('notifPrefs', {}))) };
};
export const setPrefs = (p: NotifPrefs) => setSetting('notifPrefs', p);

export async function show(title: string, body: string, tag?: string) {
  if (!notifSupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
    else new Notification(title, { body, tag });
    return true;
  } catch {
    return false;
  }
}

export interface Planned {
  /** Identifiant stable : le même rappel n'est jamais envoyé deux fois. */
  key: string;
  /** Heure d'envoi (ms). */
  at: number;
  title: string;
  body: string;
  url?: string;
}

/** Heure locale de l'appareil → instant précis. */
const at = (date: ISODate, minutes: number) => {
  const d = fromISO(date);
  d.setHours(0, minutes, 0, 0);
  return d.getTime();
};
const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;

/**
 * Tous les rappels prévus sur les `days` prochains jours, à partir de `from`.
 * Sert à la fois au service d'envoi (appli fermée) et à la vérification locale (appli ouverte).
 */
export async function planReminders(from = new Date(), days = 7, prefs?: NotifPrefs): Promise<Planned[]> {
  const p = prefs ?? (await getPrefs());
  if (!p.enabled) return [];
  const out: Planned[] = [];
  const start = toISO(from);
  const end = addDays(start, days);
  const all = await db.tasks.toArray();
  const views = expandTasks(all, start, addDays(end, 1)).filter((t) => !isClosed(t));
  const onDay = (d: ISODate) => views.filter((t) => t.date === d);
  const fin = p.payments ? { incomes: await db.incomes.toArray(), fixed: (await db.fixedExpenses.toArray()).filter((x) => !x.deleted), payments: await db.payments.toArray() } : null;
  const prayer = normalizePrayer(await getSetting<unknown>('prayer', null));
  const firstEv = (list: typeof views) => list.filter((t) => t.kind === 'event' && t.time).sort((a, b) => (a.time! < b.time! ? -1 : 1))[0];

  for (let i = 0; i <= days; i++) {
    const d = addDays(start, i);
    const day = onDay(d);
    // Rendez-vous et tâches à heure fixe
    for (const t of day) {
      if (!t.time || t.remindBefore === -1) continue;
      const isEvent = t.kind === 'event';
      if (isEvent && !p.events) continue;
      if (!isEvent && !(p.priority && t.priority === 'must') && t.remindBefore === undefined) continue;
      const before = t.remindBefore ?? (isEvent ? p.eventsBefore : 0);
      out.push({
        key: `t:${t.id}:${d}:${t.time}:${before}`,
        at: at(d, timeToMin(t.time) - before),
        title: isEvent ? `Rendez-vous à ${t.time}` : `C'est l'heure : ${t.title}`,
        body: isEvent ? `${t.title}${t.location ? ' · ' + t.location : ''}` : 'Tâche essentielle du jour',
        url: '#/today',
      });
    }
    const morning = timeToMin(p.dailyTime);
    if (p.daily) {
      const tasks = day.filter((t) => t.kind === 'task');
      const ev = day.filter((t) => t.kind === 'event');
      const first = firstEv(day);
      const must = tasks.filter((t) => t.priority === 'must');
      out.push({
        key: `daily:${d}`,
        at: at(d, morning),
        title: 'Ta journée',
        body: [`${plural(tasks.length, 'tâche')}, ${ev.length} rendez-vous${first ? ` (1er à ${first.time} : ${first.title})` : ''}`, must.length ? `Essentiel : ${must.slice(0, 3).map((t) => t.title).join(', ')}` : '']
          .filter(Boolean)
          .join('\n'),
        url: '#/today',
      });
    }
    if (p.weekly && weekday(d) === 1) {
      const wk = views.filter((t) => t.date! >= d && t.date! <= addDays(d, 6));
      out.push({ key: `weekly:${d}`, at: at(d, morning), title: 'Ta semaine', body: `${plural(wk.filter((t) => t.kind === 'task').length, 'tâche')} et ${wk.filter((t) => t.kind === 'event').length} rendez-vous prévus`, url: '#/calendar' });
    }
    if (p.deadlines) {
      for (const t of all) {
        if (t.deleted || isClosed(t) || !t.dueDate) continue;
        if (t.dueDate === d) out.push({ key: `due:${t.id}:${t.dueDate}:0`, at: at(d, morning), title: "Échéance aujourd'hui", body: t.title, url: '#/today' });
        if (t.dueDate === addDays(d, 1)) out.push({ key: `due:${t.id}:${t.dueDate}:1`, at: at(d, morning), title: 'Échéance demain', body: t.title, url: '#/today' });
      }
    }
    if (fin) {
      for (const o of financeOccurrencesIn(fin, d, d)) {
        if (o.refType === 'fixed' && o.confirmed === undefined) out.push({ key: `pay:${o.refId}:${o.date}`, at: at(d, morning), title: "Prélèvement aujourd'hui", body: `${o.label} · ${eur(o.planned)}`, url: '#/budget' });
      }
    }
    if (p.evening) {
      const tomorrow = onDay(addDays(d, 1));
      const left = day.filter((t) => t.kind === 'task');
      const first = firstEv(tomorrow);
      const lines = [
        `Demain : ${plural(tomorrow.filter((t) => t.kind === 'task').length, 'tâche')}, ${tomorrow.filter((t) => t.kind === 'event').length} rendez-vous${first ? ` (1er à ${first.time} : ${first.title})` : ''}`,
        left.length ? `Encore ${plural(left.length, 'tâche')} ouverte${left.length > 1 ? 's' : ''} aujourd'hui` : '',
        'Prends une minute pour ton journal.',
      ];
      out.push({ key: `evening:${d}`, at: at(d, timeToMin(p.eveningTime)), title: 'Ta soirée', body: lines.filter(Boolean).join('\n'), url: '#/journal' });
    }
    if (p.prayers) {
      const times = prayerDates(d, prayer);
      for (const pr of PRAYERS) {
        const when = (times[pr.key] as Date).getTime() - p.prayersBefore * 60_000;
        const hhmm = (times[pr.key] as Date).toTimeString().slice(0, 5);
        out.push({ key: `pr:${pr.key}:${d}:${hhmm}:${p.prayersBefore}`, at: when, title: pr.name, body: p.prayersBefore ? `Dans ${p.prayersBefore} min (${hhmm})` : `C'est l'heure de la prière (${hhmm})`, url: '#/today' });
      }
    }
  }
  const t0 = from.getTime();
  const limit = t0 + days * 86400_000;
  return out.filter((x) => x.at >= t0 - 20 * 60_000 && x.at <= limit).sort((a, b) => a.at - b.at);
}

/**
 * Appli ouverte, sans service d'envoi sur cet appareil : on vérifie chaque minute ce qui est dû
 * (dans les 20 dernières minutes). Chaque rappel n'est envoyé qu'une fois.
 */
export async function checkReminders(nowDate = new Date()) {
  const prefs = await getPrefs();
  if (!prefs.enabled || !notifSupported() || Notification.permission !== 'granted') return;
  if (await getMeta<boolean>('pushActive', false)) return; // le service s'en charge (sinon : doublons)
  const sent = new Set(await getMeta<string[]>('notified', []));
  const t = nowDate.getTime();
  const due = (await planReminders(new Date(t - 20 * 60_000), 1, prefs)).filter((x) => x.at <= t && x.at >= t - 20 * 60_000 && !sent.has(x.key));
  for (const x of due) {
    sent.add(x.key);
    await show(x.title, x.body, x.key);
  }
  if (due.length) await setMeta('notified', [...sent].slice(-400));
}
