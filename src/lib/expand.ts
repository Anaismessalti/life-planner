// Fonctions pures sur les tâches (sans base de données) : partagées par l'app et l'assistant Telegram (serveur).
import type { ISODate, Task } from '../db/types';
import { occurrences } from './recurrence';

/** Une tâche telle qu'affichée un jour donné (réelle ou occurrence virtuelle d'une série). */
export type TaskView = Task & { virtual?: boolean };

/** Terminée, ou close autrement (annulée, plus nécessaire…) : ne se reporte plus et ne compte plus comme « à faire ». */
export const isClosed = (t: Task) => t.status === 'done' || !!t.outcome;
export const isOpen = (t: Task) => !t.deleted && !isClosed(t);
/** Rendez-vous sur plusieurs jours (séjour, voyage) ? */
export const isMultiDay = (t: Task) => t.kind === 'event' && !!t.date && !!t.endDate && t.endDate > t.date;
/** Le rendez-vous occupe-t-il ce jour (premier jour, ou un jour du séjour) ? */
export const spansDay = (t: Task, d: ISODate) => t.date === d || (isMultiDay(t) && t.date! < d && d <= t.endDate!);
/** Jour n sur N d'un séjour (1 = arrivée). */
export function stayDay(t: Task, d: ISODate) {
  if (!isMultiDay(t)) return undefined;
  const n = Math.round((Date.parse(d) - Date.parse(t.date!)) / 864e5) + 1;
  const total = Math.round((Date.parse(t.endDate!) - Date.parse(t.date!)) / 864e5) + 1;
  return n >= 1 && n <= total ? { n, total } : undefined;
}

export const occurrenceId = (seriesId: string, date: ISODate) => `${seriesId}_${date}`;

export const isSeries = (t: Task) => !!t.recurrence && !t.seriesId;

/**
 * Développe la source de données unique en tâches visibles sur [from, to].
 * Les vues jour, semaine, mois et Aujourd'hui passent toutes par ici :
 * elles restent donc parfaitement synchronisées.
 */
export function expandTasks(all: Task[], from: ISODate, to: ISODate): TaskView[] {
  const live = all.filter((t) => !t.deleted);
  const byId = new Map(all.map((t) => [t.id, t]));
  const out: TaskView[] = [];
  for (const t of live) {
    if (isSeries(t)) {
      if (!t.date) continue;
      for (const occ of occurrences(t.date, t.recurrence!, from, to)) {
        const inst = byId.get(occurrenceId(t.id, occ)) || (t.splitFrom ? byId.get(occurrenceId(t.splitFrom, occ)) : undefined);
        if (inst) continue; // l'occurrence matérialisée (ou supprimée) remplace la virtuelle
        out.push({
          ...t,
          id: occurrenceId(t.id, occ),
          seriesId: t.id,
          occurrenceDate: occ,
          date: occ,
          recurrence: undefined,
          status: 'todo',
          doneAt: undefined,
          subtasks: t.subtasks.map((s) => ({ ...s, done: false })),
          postponeHistory: [],
          originalDate: undefined,
          virtual: true,
        });
      }
    } else if (t.date && t.date <= to && (isMultiDay(t) ? t.endDate! : t.date) >= from) {
      out.push(t);
    }
  }
  return out.sort(sortTasks);
}

export function sortTasks(a: Task, b: Task) {
  if ((a.date || '') !== (b.date || '')) return (a.date || '').localeCompare(b.date || '');
  if (!!a.time !== !!b.time) return a.time ? -1 : 1;
  if (a.time && b.time && a.time !== b.time) return a.time.localeCompare(b.time);
  const p = { must: 0, should: 1, could: 2 };
  if (p[a.priority] !== p[b.priority]) return p[a.priority] - p[b.priority];
  return a.createdAt - b.createdAt;
}

