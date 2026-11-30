// Bilan du soir : les suivis du journal que tu coches le plus, à cocher depuis Telegram.
import type { DayLog, Tracker } from '../../src/db/types';

export type LogLite = Pick<DayLog, 'id' | 'date' | 'mood' | 'closedAt' | 'deleted'> & { items?: string[] };
export type TrackerLite = Pick<Tracker, 'id' | 'name' | 'group' | 'hidden' | 'order' | 'deleted'>;

/** Rubriques posées le soir (« es-tu sortie ? as-tu vu du monde ? ») : pas la prière, le cycle ni les soins, suivis ailleurs. */
const ASK_GROUPS = new Set(['sorties', 'social', 'amour', 'journee', 'moi', 'travail', 'maison', 'sante', 'etudes', 'autres']);
const PREFERRED = ['sorties', 'social', 'amour'];

/** Déjà rempli dans l'app : rituel du soir fait, ou humeur et au moins une activité notées. */
export function eveningDone(log: LogLite | undefined) {
  return !!log && !log.deleted && (!!log.closedAt || (!!log.mood && (log.items?.length || 0) > 0));
}

/** Jusqu'à 8 suivis : les plus cochés ces 30 derniers jours, sinon les sorties et les proches par défaut. */
export function eveningOptions(trackers: TrackerLite[], recent: LogLite[], max = 8): string[] {
  const live = trackers.filter((t) => !t.deleted && !t.hidden && ASK_GROUPS.has(t.group));
  const count = new Map<string, number>();
  for (const l of recent) for (const id of l.items || []) count.set(id, (count.get(id) || 0) + 1);
  const rank = (t: TrackerLite) => [-(count.get(t.id) || 0), PREFERRED.includes(t.group) ? PREFERRED.indexOf(t.group) : 9, t.order] as const;
  return live
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
    })
    .slice(0, max)
    .map((t) => t.id);
}

export const MOOD_BUTTONS = [
  { value: 1, label: '😣' },
  { value: 2, label: '😕' },
  { value: 3, label: '🙂' },
  { value: 4, label: '😊' },
  { value: 5, label: '🤩' },
];
