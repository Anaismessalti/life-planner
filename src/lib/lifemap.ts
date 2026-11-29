// Les trois questions de la vie quotidienne : quel genre de journée, quelles sorties (chill ou soirée, où),
// et où j'ai dormi. Tout se lit à partir des activités déjà notées : les anciens jours restent comptés.
import { db, upsert } from '../db/db';
import type { DayItem, DayLog, ISODate, Tracker } from '../db/types';

// ---- Ma journée : un seul type par jour ----
export const DAY_TYPES = ['tr-bureau', 'tr-teletravail', 'tr-conge', 'tr-voyage', 'tr-malade', 'tr-weekend'] as const;
export type DayTypeId = (typeof DAY_TYPES)[number];
export const DAY_TYPE_LABEL: Record<DayTypeId, string> = {
  'tr-bureau': 'Bureau',
  'tr-teletravail': 'Télétravail',
  'tr-conge': 'Congé',
  'tr-voyage': 'Voyage',
  'tr-malade': 'Malade',
  'tr-weekend': 'Week-end',
};
export const DAY_TYPE_COLOR: Record<DayTypeId, string> = {
  'tr-bureau': '#7E2259',
  'tr-teletravail': '#3E9C9B',
  'tr-conge': '#E9B730',
  'tr-voyage': '#5C7FA3',
  'tr-malade': '#9C8A96',
  'tr-weekend': '#D37BA7',
};
/** Quand deux types sont cochés (anciens jours), le plus marquant l'emporte. */
const PRIORITY: DayTypeId[] = ['tr-malade', 'tr-voyage', 'tr-conge', 'tr-bureau', 'tr-teletravail', 'tr-weekend'];
export const isWeekend = (d: ISODate) => [0, 6].includes(new Date(d + 'T12:00:00').getDay());

/** Le type de la journée, ou undefined si rien n'est noté. `check` : Bureau et Télétravail cochés le même jour. */
export function dayType(log: Pick<DayLog, 'date' | 'items'> | undefined): { id?: DayTypeId; check: boolean } {
  if (!log) return { check: false };
  const ids = new Set(log.items.map((i) => i.trackerId));
  const id = PRIORITY.find((t) => ids.has(t));
  if (id) return { id, check: ids.has('tr-bureau') && ids.has('tr-teletravail') };
  // Ancienne case « Journée à la maison » : week-end le samedi et le dimanche, repos sinon.
  if (ids.has('tr-maison')) return { id: isWeekend(log.date) ? 'tr-weekend' : 'tr-conge', check: false };
  return { check: false };
}

// ---- Sorties ----
export type Vibe = 'chill' | 'soiree';
export type Where = 'home' | 'host' | 'out';
export const WHERE_LABEL: Record<Where, string> = { home: 'Chez moi', host: 'Chez quelqu’un', out: 'Dehors' };
export const OUTING_FAMILIES: { id: string; label: string }[] = [
  { id: 'table', label: 'À table' },
  { id: 'fete', label: 'Verre et fête' },
  { id: 'culture', label: 'Culture' },
  { id: 'dehors', label: 'Balade et shopping' },
  { id: 'autres', label: 'Autres' },
];
/** Famille, ambiance et lieu par défaut de chaque type de sortie. */
export const OUTING_META: Record<string, { family: string; vibe: Vibe; where?: Where }> = {
  'tr-cafe': { family: 'table', vibe: 'chill', where: 'out' },
  'tr-dejeuner': { family: 'table', vibe: 'chill', where: 'out' },
  'tr-brunch': { family: 'table', vibe: 'chill', where: 'out' },
  'tr-diner': { family: 'table', vibe: 'chill', where: 'out' },
  'tr-verre': { family: 'fete', vibe: 'chill', where: 'out' },
  'tr-apero-appart': { family: 'fete', vibe: 'chill' },
  'tr-apero': { family: 'fete', vibe: 'chill' },
  'tr-recevoir': { family: 'fete', vibe: 'chill', where: 'home' },
  'tr-soiree': { family: 'fete', vibe: 'soiree' },
  'tr-boite': { family: 'fete', vibe: 'soiree', where: 'out' },
  'tr-anniv': { family: 'fete', vibe: 'soiree' },
  'tr-cinema': { family: 'culture', vibe: 'chill', where: 'out' },
  'tr-expo': { family: 'culture', vibe: 'chill', where: 'out' },
  'tr-spectacle': { family: 'culture', vibe: 'chill', where: 'out' },
  'tr-concert': { family: 'culture', vibe: 'soiree', where: 'out' },
  'tr-shopping': { family: 'dehors', vibe: 'chill', where: 'out' },
  'tr-balade': { family: 'dehors', vibe: 'chill', where: 'out' },
  'tr-marche-noel': { family: 'dehors', vibe: 'chill', where: 'out' },
  'tr-patinoire': { family: 'dehors', vibe: 'chill', where: 'out' },
  'tr-spa': { family: 'dehors', vibe: 'chill', where: 'out' },
};
export const familyOf = (t: Pick<Tracker, 'id'>) => OUTING_META[t.id]?.family || 'autres';
export const isOuting = (t: Pick<Tracker, 'group'> | undefined) => t?.group === 'sorties';
export const vibeOf = (item: DayItem, t: Pick<Tracker, 'id'>): Vibe => item.vibe || OUTING_META[t.id]?.vibe || 'chill';
export const whereOf = (item: DayItem, t: Pick<Tracker, 'id'>): Where | undefined => item.where || OUTING_META[t.id]?.where;

// ---- Où j'ai dormi (la nuit qui précède le jour noté, comme le sommeil) ----
export type SleptAt = 'home' | 'friend' | 'partner' | 'family' | 'away';
export const SLEPT_LABEL: Record<SleptAt, string> = {
  home: 'Chez moi',
  friend: 'Chez une copine',
  partner: 'Chez mon copain',
  family: 'En famille',
  away: 'Hôtel, voyage',
};

// ---- Les chiffres de « Ma vie » ----
export interface LifeStats {
  days: { id: DayTypeId; days: number }[];
  typed: number;
  untyped: number;
  check: number;
  outings: {
    total: number;
    soiree: number;
    chill: number;
    byType: { tracker: Tracker; count: number }[];
    where: Record<Where | 'unknown', number>;
    list: { date: ISODate; tracker: Tracker; item: DayItem }[];
  };
  nights: { noted: number; away: number; byWhere: { id: SleptAt; nights: number }[]; byHost: { id: string; nights: number }[] };
  people: { id: string; outings: number; nights: number }[];
}

export function lifeStats(logs: DayLog[], trackers: Tracker[], from: ISODate, to: ISODate, elapsed: number): LifeStats {
  const byId = new Map(trackers.map((t) => [t.id, t]));
  const inRange = logs.filter((l) => !l.deleted && l.date >= from && l.date <= to);
  const days = new Map<DayTypeId, number>();
  let check = 0;
  const outings: LifeStats['outings'] = { total: 0, soiree: 0, chill: 0, byType: [], where: { home: 0, host: 0, out: 0, unknown: 0 }, list: [] };
  const typeCount = new Map<string, number>();
  const nightsWhere = new Map<SleptAt, number>();
  const nightsHost = new Map<string, number>();
  const people = new Map<string, { outings: number; nights: number }>();
  const person = (id: string) => people.get(id) || (people.set(id, { outings: 0, nights: 0 }), people.get(id)!);
  let noted = 0;
  for (const l of inRange) {
    const dt = dayType(l);
    if (dt.id) days.set(dt.id, (days.get(dt.id) || 0) + 1);
    if (dt.check) check++;
    for (const it of l.items) {
      const t = byId.get(it.trackerId);
      if (!t || !isOuting(t)) continue;
      outings.total++;
      outings[vibeOf(it, t)]++;
      outings.where[whereOf(it, t) || 'unknown']++;
      typeCount.set(t.id, (typeCount.get(t.id) || 0) + 1);
      outings.list.push({ date: l.date, tracker: t, item: it });
      for (const p of new Set(it.people || [])) person(p).outings++;
    }
    const s = l.sleep?.where as SleptAt | undefined;
    if (s) {
      noted++;
      nightsWhere.set(s, (nightsWhere.get(s) || 0) + 1);
      if (s !== 'home' && l.sleep?.host) {
        nightsHost.set(l.sleep.host, (nightsHost.get(l.sleep.host) || 0) + 1);
        person(l.sleep.host).nights++;
      }
    }
  }
  outings.byType = [...typeCount].map(([id, count]) => ({ tracker: byId.get(id)!, count })).sort((a, b) => b.count - a.count);
  outings.list.sort((a, b) => (a.date < b.date ? 1 : -1));
  const typed = [...days.values()].reduce((s, n) => s + n, 0);
  return {
    days: DAY_TYPES.filter((id) => days.get(id)).map((id) => ({ id, days: days.get(id)! })),
    typed,
    untyped: Math.max(0, elapsed - typed),
    check,
    outings,
    nights: {
      noted,
      away: noted - (nightsWhere.get('home') || 0),
      byWhere: [...nightsWhere].map(([id, nights]) => ({ id, nights })).sort((a, b) => b.nights - a.nights),
      byHost: [...nightsHost].map(([id, nights]) => ({ id, nights })).sort((a, b) => b.nights - a.nights),
    },
    people: [...people].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.outings + b.nights - (a.outings + a.nights)),
  };
}

// ---- Migration douce : rien n'est effacé, les anciens jours gardent leurs activités ----
export const NEW_TRACKERS: [string, string, string, string, Tracker['group']][] = [
  ['tr-weekend', 'Week-end', 'sofa', '#D37BA7', 'journee'],
  ['tr-dejeuner', 'Déjeuner', 'utensils', '#C98A4B', 'sorties'],
  ['tr-apero-appart', 'Apéro appart', 'sofa', '#E0789E', 'sorties'],
  ['tr-spectacle', 'Spectacle / stand-up', 'ticket', '#8E6BB0', 'sorties'],
  ['tr-balade', 'Balade', 'footprints', '#4E9A6A', 'sorties'],
  ['tr-marche-noel', 'Marché de Noël', 'gift', '#C0395A', 'sorties'],
  ['tr-patinoire', 'Patinoire', 'sparkles', '#5B6FB5', 'sorties'],
  ['tr-spa', 'Spa / hammam', 'bath', '#C7A0C9', 'sorties'],
];

/** Ajoutées ensuite (29/11 au soir). */
export const NEW_TRACKERS_2: [string, string, string, string, Tracker['group']][] = [['tr-ecran', 'Film / série', 'tv', '#5B6FB5', 'moi']];

/** Range les activités existantes dans la nouvelle organisation (une seule fois, sans écraser un nom choisi). */
export async function migrateLifeMap() {
  if (await db.meta.get('mig-lifemap-v1')) return;
  const patch = async (id: string, fn: (t: Tracker) => Partial<Tracker> | null) => {
    const t = await db.trackers.get(id);
    if (!t || t.deleted) return;
    const p = fn(t);
    if (p) await upsert<Tracker>('trackers', { ...t, ...p });
  };
  for (const id of ['tr-bureau', 'tr-teletravail', 'tr-conge', 'tr-voyage', 'tr-malade']) await patch(id, (t) => (t.group === 'journee' ? null : { group: 'journee' }));
  await patch('tr-verre', (t) => (t.name === 'Verre en ville' ? { name: 'Apéro bar' } : null));
  // « Apéro » existe désormais en deux : bar ou appart. L'ancien reste lisible sur les jours passés.
  await patch('tr-apero', () => ({ hidden: true }));
  // Une soirée (et HENDAYE le lendemain) le dit déjà : « Alcool » n'est plus une case. Les anciens jours restent lisibles.
  await patch('tr-alcool', () => ({ hidden: true }));
  await patch('tr-cinema', (t) => (t.name === 'Cinéma' ? { name: 'Ciné' } : null));
  await patch('tr-anniv', (t) => (t.group === 'sorties' ? null : { group: 'sorties' }));
  await patch('tr-recevoir', (t) => (t.group === 'sorties' ? null : { group: 'sorties' }));
  await db.meta.put({ key: 'mig-lifemap-v1', value: true });
}
