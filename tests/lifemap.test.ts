import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/db';
import { seedDefaults } from '../src/db/seed';
import type { DayLog, Tracker } from '../src/db/types';
import { dayType, lifeStats, migrateLifeMap } from '../src/lib/lifemap';
import { suggestFromEvent } from '../src/lib/bridge';

process.env.TZ = 'Europe/Paris';
const L = (date: string, extra: Partial<DayLog> = {}): DayLog => ({ id: date, date, items: [], createdAt: 1, updatedAt: 1, ...extra });
const tr = (id: string, group: Tracker['group'], name = id): Tracker => ({ id, name, icon: 'x', color: '#000', order: 0, group, createdAt: 1, updatedAt: 1 });

describe('Ma journée', () => {
  it('un seul type par jour, le plus marquant gagne, bureau + TT à vérifier', () => {
    expect(dayType(L('2026-11-24', { items: [{ trackerId: 'tr-teletravail' }] })).id).toBe('tr-teletravail');
    expect(dayType(L('2026-11-24', { items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-malade' }] })).id).toBe('tr-malade');
    expect(dayType(L('2026-11-24', { items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-teletravail' }] }))).toEqual({ id: 'tr-bureau', check: true });
    // Ancienne « Journée à la maison » : week-end le dimanche, repos en semaine.
    expect(dayType(L('2026-11-29', { items: [{ trackerId: 'tr-maison' }] })).id).toBe('tr-weekend');
    expect(dayType(L('2026-11-25', { items: [{ trackerId: 'tr-maison' }] })).id).toBe('tr-conge');
    expect(dayType(L('2026-11-25')).id).toBeUndefined();
  });
});

describe('Ma vie : sorties, nuits, avec qui', () => {
  const trackers = [tr('tr-verre', 'sorties', 'Apéro bar'), tr('tr-brunch', 'sorties'), tr('tr-soiree', 'sorties'), tr('tr-apero', 'sorties'), tr('tr-sport', 'moi'), tr('tr-bureau', 'journee')];
  const logs = [
    L('2026-11-21', { items: [{ trackerId: 'tr-brunch', people: ['lea'] }, { trackerId: 'tr-soiree', people: ['lea', 'yas'] }] }),
    L('2026-11-22', { items: [{ trackerId: 'tr-verre', vibe: 'soiree', where: 'out' }, { trackerId: 'tr-sport' }], sleep: { where: 'friend', host: 'lea' } }),
    L('2026-11-23', { items: [{ trackerId: 'tr-apero' }, { trackerId: 'tr-bureau' }], sleep: { where: 'home' } }),
    L('2026-11-24', { items: [{ trackerId: 'tr-brunch' }], deleted: true }),
  ];
  const s = lifeStats(logs, trackers, '2026-11-01', '2026-11-30', 10);
  it('compte les sorties (pas les jours), chill ou soirée, anciennes activités comprises', () => {
    expect(s.outings.total).toBe(4);
    expect(s.outings.soiree).toBe(2);
    expect(s.outings.chill).toBe(2);
    expect(s.outings.where.out).toBe(2); // brunch (par défaut dehors) + apéro bar
  });
  it('nuits ailleurs et chez qui ; personnes : sorties et nuits', () => {
    expect(s.nights).toMatchObject({ noted: 2, away: 1, byHost: [{ id: 'lea', nights: 1 }] });
    expect(s.people[0]).toEqual({ id: 'lea', outings: 2, nights: 1 });
  });
  it('jours sans type comptés à part, jamais comme zéro', () => {
    expect(s.days).toEqual([{ id: 'tr-bureau', days: 1 }]);
    expect(s.untyped).toBe(9);
  });
});

describe('Migration douce', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });
  it('range les activités sans rien effacer ni écraser un nom choisi', async () => {
    await seedDefaults();
    await db.trackers.update('tr-cinema', { name: 'Films' });
    await db.daylogs.put(L('2026-10-01', { items: [{ trackerId: 'tr-apero' }, { trackerId: 'tr-alcool' }] }));
    await migrateLifeMap();
    expect((await db.trackers.get('tr-bureau'))?.group).toBe('journee');
    expect((await db.trackers.get('tr-verre'))?.name).toBe('Apéro bar');
    expect((await db.trackers.get('tr-cinema'))?.name).toBe('Films');
    expect((await db.trackers.get('tr-apero'))?.hidden).toBe(true);
    expect((await db.trackers.get('tr-alcool'))?.deleted).toBeFalsy();
    expect((await db.daylogs.get('2026-10-01'))?.items).toHaveLength(2);
    expect(await db.trackers.get('tr-weekend')).toBeTruthy();
    expect(await db.trackers.get('tr-patinoire')).toBeTruthy();
  });
  it('l’agenda propose les nouveaux types : déjeuner, patinoire, apéro appart', async () => {
    const ts = [tr('tr-dejeuner', 'sorties'), tr('tr-patinoire', 'sorties'), tr('tr-apero-appart', 'sorties'), tr('tr-verre', 'sorties'), tr('tr-diner', 'sorties')];
    const ev = (title: string) => ({ id: 't', kind: 'event' as const, title, priority: 'should' as const, subtasks: [], status: 'todo' as const, date: '2026-12-04', createdAt: 1, updatedAt: 1 });
    expect(suggestFromEvent(ev('Déj avec Léa') as any, ts, [])?.tracker.id).toBe('tr-dejeuner');
    expect(suggestFromEvent(ev('Patinoire Hôtel de Ville') as any, ts, [])?.tracker.id).toBe('tr-patinoire');
    expect(suggestFromEvent(ev('Apéro chez Yasmine') as any, ts, [])?.tracker.id).toBe('tr-apero-appart');
    expect(suggestFromEvent(ev('Apéro au Perchoir') as any, ts, [])?.tracker.id).toBe('tr-verre');
  });
});

describe('Film / série du journal → Films & livres', async () => {
  const { planWatch } = await import('../src/lib/watch');
  const M = (id: string, title: string, kind: 'film' | 'serie', status: any, extra = {}) => ({ id, title, kind, status, createdAt: 1, updatedAt: 1, ...extra });
  it('nouveau titre : un film vu est fini, une série est en cours, datés du jour', () => {
    expect(planWatch([], 'dune', 'film', '2026-11-29').create).toEqual({ kind: 'film', title: 'Dune', status: 'fini', startedAt: '2026-11-29', finishedAt: '2026-11-29' });
    expect(planWatch([], 'The Bear', 'serie', '2026-11-29').create).toMatchObject({ status: 'encours', startedAt: '2026-11-29' });
  });
  it('titre déjà dans la liste : relié sans doublon (accents, majuscules), dates jamais écrasées', () => {
    const all = [M('a', 'Amélie', 'film', 'envie'), M('b', 'The Bear', 'serie', 'encours', { startedAt: '2026-10-01' }), M('c', 'Dune', 'film', 'fini', { startedAt: '2026-01-01', finishedAt: '2026-01-01' })];
    expect(planWatch(all as any, 'amelie', 'film', '2026-11-29')).toEqual({ id: 'a', patch: { status: 'fini', startedAt: '2026-11-29', finishedAt: '2026-11-29' } });
    expect(planWatch(all as any, 'the bear', 'serie', '2026-11-29')).toEqual({ id: 'b', patch: undefined });
    expect(planWatch(all as any, 'DUNE', 'film', '2026-11-29')).toEqual({ id: 'c', patch: undefined });
    // Même titre mais autre type : un nouveau titre.
    expect(planWatch(all as any, 'Dune', 'serie', '2026-11-29').create).toBeTruthy();
  });
  it('un film « à voir » vu dans la journée quitte la liste : ponctuation ignorée, type corrigé', () => {
    const all = [M('s', 'Spider-Man : Across the Spider-Verse', 'film', 'envie'), M('f', 'Fleabag', 'serie', 'envie'), M('l', 'Dune', 'livre' as any, 'envie')];
    expect(planWatch(all as any, 'spider man across the spider verse', 'film', '2026-11-29')).toEqual({ id: 's', patch: { status: 'fini', startedAt: '2026-11-29', finishedAt: '2026-11-29' } });
    expect(planWatch(all as any, 'Fleabag', 'film', '2026-11-29')).toEqual({ id: 'f', patch: { status: 'fini', kind: 'film', startedAt: '2026-11-29', finishedAt: '2026-11-29' } });
    // Un livre du même nom n'est jamais pris pour le film.
    expect(planWatch(all as any, 'Dune', 'film', '2026-11-29').create).toBeTruthy();
  });
});
