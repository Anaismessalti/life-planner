// « Film / série » du journal : le titre vu va directement dans Films & livres, sans doublon.
import { create, db, update } from '../db/db';
import type { DayItem, ISODate, Media } from '../db/types';

/** Titre comparable : sans accents, majuscules ni ponctuation (« Spider-Man : Across » = « spider man across »). */
export const normTitle = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' et ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const norm = normTitle;

/** Ce qu'il faut faire dans la liste : relier un titre existant (en le mettant à jour) ou en créer un. */
export function planWatch(all: Media[], title: string, kind: 'film' | 'serie', date: ISODate): { id?: string; patch?: Partial<Media>; create?: Omit<Media, 'id' | 'createdAt' | 'updatedAt'> } {
  const t = title.trim();
  const same = (x: Media) => !x.deleted && norm(x.title) === norm(t);
  // Le même type d'abord ; sinon un film/une série encore « à voir » ou en cours rangé dans l'autre type (pas les livres, pas ce qui est déjà vu).
  const other = all.find((x) => same(x) && x.kind !== kind && x.kind !== 'livre' && x.status !== 'fini' && x.status !== 'abandon');
  const m = all.find((x) => same(x) && x.kind === kind) || other;
  // Un film vu d'un coup est fini ; une série vue ce soir est en cours.
  const target: Media['status'] = kind === 'film' ? 'fini' : 'encours';
  if (m) {
    if (m.status === 'fini' || m.status === target) return { id: m.id, patch: m.startedAt ? undefined : { startedAt: date } };
    const patch: Partial<Media> = { status: target };
    if (m.kind !== kind) patch.kind = kind;
    if (!m.startedAt) patch.startedAt = date;
    if (target === 'fini' && !m.finishedAt) patch.finishedAt = date;
    return { id: m.id, patch };
  }
  return { create: { kind, title: t[0].toUpperCase() + t.slice(1), status: target, startedAt: date, ...(target === 'fini' ? { finishedAt: date } : {}) } };
}

export async function linkWatched(title: string, kind: 'film' | 'serie', date: ISODate): Promise<NonNullable<DayItem['media']>> {
  const all = await db.media.toArray();
  const p = planWatch(all, title, kind, date);
  if (p.create) {
    const m = await create<Media>('media', p.create);
    return { id: m.id, title: m.title, kind };
  }
  if (p.patch) await update<Media>('media', p.id!, p.patch);
  const m = all.find((x) => x.id === p.id)!;
  return { id: m.id, title: m.title, kind };
}

/** Le petit mot après l'ajout : on dit où le titre est rangé. */
export function watchToast(title: string, kind: 'film' | 'serie', status?: Media['status']): string {
  if (status === 'fini' || (!status && kind === 'film')) return `« ${title} » est rangé dans Vus`;
  return `« ${title} » est dans En cours`;
}
