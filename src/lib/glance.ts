// « Mon mois en jours » : le bilan qu'on lit d'un coup d'œil. Tout est compté en JOURS, rapporté
// au nombre de jours de la période (30, 31, 7…).
// Règles de lecture :
// - « Mes journées » : un seul type par jour (travail, vacances, week-end…), donc les chiffres s'additionnent ;
// - « Ce que j'ai vécu » : un même jour peut compter dans plusieurs lignes (télétravail ET vu du monde), donc
//   chaque ligne se lit seule, sur le total des jours, jamais en part d'un tout ;
// - un jour non noté n'est jamais un jour « sans » : il reste vide, et son nombre est affiché.
import type { Contact, DayLog, ISODate, Tracker } from '../db/types';
import { isLogged } from './analytics';
import { range } from './dates';
import { formOf } from './lifeforms';
import { OUTING_FAMILIES, dayType, familyOf, isOuting, type DayTypeId } from './lifemap';

export type GlanceDayKind = 'remote' | 'office' | 'holiday' | 'weekend' | 'sick';

/** Les types de journée regroupés : congé + voyage = vacances. */
export const GLANCE_DAY: { id: GlanceDayKind; label: string; color: string; from: DayTypeId[] }[] = [
  { id: 'remote', label: 'télétravail', color: '#3E9C9B', from: ['tr-teletravail'] },
  { id: 'office', label: 'bureau', color: '#8E1238', from: ['tr-bureau'] },
  { id: 'holiday', label: 'vacances', color: '#E9B730', from: ['tr-conge', 'tr-voyage'] },
  { id: 'weekend', label: 'week-end', color: '#D88A8C', from: ['tr-weekend'] },
  { id: 'sick', label: 'malade', color: '#9C8A96', from: ['tr-malade'] },
];
const KIND_OF = new Map<DayTypeId, GlanceDayKind>(GLANCE_DAY.flatMap((k) => k.from.map((f) => [f, k.id] as const)));

/** État d'une case du calendrier : à venir, avant le début du journal, non noté, noté. */
export type CellState = 'future' | 'before' | 'empty' | 'noted';

export interface GlanceRow {
  id: string;
  label: string;
  days: number;
  /** Les jours concernés, pour la petite frise. */
  dates: Set<ISODate>;
  /** Une précision courte : « dont 3 soirées », « surtout avec Léa ». */
  sub?: string;
}

export interface Glance {
  dates: ISODate[];
  /** Jours de la période (30, 31, 7, 365). */
  total: number;
  /** Jours déjà passés, aujourd'hui inclus. */
  elapsed: number;
  /** Jours notés dans le journal. */
  noted: number;
  /** Jours passés mais avant la toute première utilisation du journal. */
  before: number;
  cells: Map<ISODate, CellState>;
  /** Un seul type par jour. */
  dayKinds: { id: GlanceDayKind; label: string; color: string; days: number; sub?: string }[];
  dayOf: Map<ISODate, GlanceDayKind>;
  /** Jours notés dont le type (travail, week-end…) n'a pas été choisi. */
  untyped: number;
  rows: { id: 'others' | 'me'; title: string; rows: GlanceRow[] }[];
  /** La phrase qui résume tout. */
  sentence: string;
}

/** Les familles de sorties, dites comme on les dit. */
const FAMILY_SHORT: Record<string, string> = { table: 'restos et cafés', fete: 'bars et fêtes', culture: 'culture', dehors: 'balades et shopping', autres: 'autres' };
const PRAYERS = ['tr-fajr', 'tr-dhuhr', 'tr-asr', 'tr-maghrib', 'tr-isha'];
/** Ces activités ne veulent pas dire qu'on a vu quelqu'un. */
const NOT_SEEN = new Set(['tr-appel', 'tr-match', 'tr-crush', 'tr-ex']);
const LOVE = new Set(['tr-date', 'tr-couple']);

const plural = (n: number, w: string) => `${n} ${w}${n > 1 && !/[sx]$/.test(w) ? 's' : ''}`;
const jours = (n: number) => plural(n, 'jour');

export function glance(logs: DayLog[], trackers: Tracker[], contacts: Contact[], from: ISODate, to: ISODate, today: ISODate): Glance {
  const dates = range(from, to);
  const byId = new Map(trackers.filter((t) => !t.deleted).map((t) => [t.id, t]));
  const people = new Map(contacts.filter((c) => !c.deleted && c.kind === 'person').map((c) => [c.id, c]));
  const live = logs.filter((l) => !l.deleted);
  const first = live.filter(isLogged).reduce<ISODate | undefined>((m, l) => (!m || l.date < m ? l.date : m), undefined);
  const byDate = new Map(live.filter((l) => l.date >= from && l.date <= to).map((l) => [l.date, l]));

  const cells = new Map<ISODate, CellState>();
  const dayOf = new Map<ISODate, GlanceDayKind>();
  const kindDays = new Map<GlanceDayKind, number>();
  const travel = { n: 0 };
  const sets = {
    seen: new Set<ISODate>(),
    outings: new Set<ISODate>(),
    love: new Set<ISODate>(),
    family: new Set<ISODate>(),
    away: new Set<ISODate>(),
    sport: new Set<ISODate>(),
    good: new Set<ISODate>(),
    hard: new Set<ISODate>(),
    hendaye: new Set<ISODate>(),
    prayers: new Set<ISODate>(),
  };
  const familyDays = new Map<string, Set<ISODate>>();
  const personDays = new Map<string, Set<ISODate>>();
  let elapsed = 0;
  let noted = 0;
  let before = 0;
  let untyped = 0;

  for (const d of dates) {
    if (d > today) {
      cells.set(d, 'future');
      continue;
    }
    elapsed++;
    const l = byDate.get(d);
    if (!l || !isLogged(l)) {
      const st: CellState = !first || d < first ? 'before' : 'empty';
      if (st === 'before') before++;
      cells.set(d, st);
      continue;
    }
    cells.set(d, 'noted');
    noted++;

    const dt = dayType(l);
    const k = dt.id ? KIND_OF.get(dt.id) : undefined;
    if (k) {
      dayOf.set(d, k);
      kindDays.set(k, (kindDays.get(k) || 0) + 1);
      if (dt.id === 'tr-voyage') travel.n++;
    } else untyped++;

    const ids = new Set<string>();
    for (const it of l.items) {
      const t = byId.get(it.trackerId);
      if (!t) continue;
      ids.add(t.id);
      const withPeople = (it.people || []).filter((p) => people.has(p));
      for (const p of withPeople) (personDays.get(p) || personDays.set(p, new Set()).get(p)!).add(d);
      // Vu du monde : quelqu'un est noté, ou une sortie / un moment à plusieurs qui n'est pas marqué « en solo ».
      const social = (isOuting(t) || t.group === 'social' || t.group === 'amour') && !NOT_SEEN.has(t.id) && !it.alone;
      if (withPeople.length || social) sets.seen.add(d);
      if (isOuting(t)) {
        sets.outings.add(d);
        const f = familyOf(t);
        (familyDays.get(f) || familyDays.set(f, new Set()).get(f)!).add(d);
      }
      if (LOVE.has(t.id)) sets.love.add(d);
      if (t.id === 'tr-famille') sets.family.add(d);
      if (formOf(t) === 'sport') sets.sport.add(d);
    }
    const sl = l.sleep?.where;
    if (sl && sl !== 'home') {
      sets.away.add(d);
      if (sl !== 'away') sets.seen.add(d);
      if (sl === 'family') sets.family.add(d);
      if (sl === 'partner') sets.love.add(d);
    }
    if (typeof l.mood === 'number') {
      if (l.mood >= 4) sets.good.add(d);
      if (l.mood <= 2) sets.hard.add(d);
    }
    if (l.feelings?.some((f) => f.id === 'hendaye')) sets.hendaye.add(d);
    if (PRAYERS.every((p) => ids.has(p))) sets.prayers.add(d);
  }

  const dayKinds = GLANCE_DAY.filter((k) => kindDays.get(k.id)).map((k) => ({
    id: k.id,
    label: k.label,
    color: k.color,
    days: kindDays.get(k.id)!,
    sub: k.id === 'holiday' && travel.n ? `dont ${plural(travel.n, 'jour')} en voyage` : undefined,
  }));

  const families = OUTING_FAMILIES.map((f) => ({ label: FAMILY_SHORT[f.id] || f.label.toLowerCase(), days: familyDays.get(f.id)?.size || 0 })).filter((f) => f.days);
  const familyText = families
    .sort((a, b) => b.days - a.days)
    .map((f) => `${f.days} ${f.label}`)
    .join(' · ');
  const top = [...personDays]
    .map(([id, s]) => ({ name: people.get(id)!.name, days: s.size }))
    .filter((p) => p.days >= 2)
    .sort((a, b) => b.days - a.days)
    .slice(0, 3)
    .map((p) => p.name);

  const row = (id: string, label: string, dates: Set<ISODate>, sub?: string): GlanceRow => ({ id, label, days: dates.size, dates, sub });
  const others = [
    row('seen', 'jours avec du monde', sets.seen, top.length ? `surtout ${top.join(', ')}` : undefined),
    row('outings', 'jours de sortie', sets.outings, familyText || undefined),
    row('love', 'jours en amoureux', sets.love),
    row('family', 'jours en famille', sets.family),
    row('away', 'nuits ailleurs', sets.away),
  ].filter((r) => r.days);
  const me = [
    row('sport', 'jours de sport', sets.sport),
    row('good', 'belles journées', sets.good, sets.hard.size ? `${plural(sets.hard.size, 'journée')} plus ${sets.hard.size > 1 ? 'difficiles' : 'difficile'}` : undefined),
    row('hendaye', 'jours HENDAYE', sets.hendaye),
    row('prayers', 'jours avec les 5 prières', sets.prayers),
  ].filter((r) => r.days);

  // La phrase : seulement ce qui existe, dans l'ordre où on se pose la question.
  const kd = (id: GlanceDayKind) => kindDays.get(id) || 0;
  const work = kd('remote') + kd('office');
  const parts: string[] = [];
  if (work) parts.push(`${jours(work)} de travail${kd('remote') && kd('office') ? ` dont ${kd('remote')} en télétravail` : kd('remote') ? ' en télétravail' : ' au bureau'}`);
  if (kd('holiday')) parts.push(`${kd('holiday')} de vacances`);
  if (sets.seen.size) parts.push(`${sets.seen.size} avec du monde`);
  if (sets.outings.size) parts.push(`${sets.outings.size} de sortie${sets.outings.size > 1 ? 's' : ''}`);
  if (sets.sport.size) parts.push(`${sets.sport.size} de sport`);
  const sentence = parts.length ? capital(joinFr(parts)) + '.' : '';

  return {
    dates,
    total: dates.length,
    elapsed,
    noted,
    before,
    cells,
    dayKinds,
    dayOf,
    untyped,
    rows: [
      { id: 'others' as const, title: 'Avec les autres', rows: others },
      { id: 'me' as const, title: 'Pour moi', rows: me },
    ].filter((g) => g.rows.length),
    sentence,
  };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function joinFr(parts: string[]) {
  if (parts.length < 2) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}`;
}
