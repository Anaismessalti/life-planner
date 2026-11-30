import { beforeEach, describe, expect, it } from 'vitest';
import { db, setSetting } from '../src/db/db';
import { DEFAULT_GROCERIES, PRAYER_TRACKERS, seedDefaults } from '../src/db/seed';
import { SYNC_TABLES } from '../src/db/types';
import { DEFAULT_PRAYER, currentPrayer, nextPrayer, normalizePrayer, prayerTimes } from '../src/lib/prayer';
import { statusPatch } from '../src/pages/notebook/MediaShelf';
import { groupThoughts } from '../src/pages/notebook/Thoughts';
import { exportAll } from '../src/lib/backup';

process.env.TZ = 'Europe/Paris';

describe('Prières', () => {
  it('horaires de Paris (12°), hiver et été, au bon fuseau', () => {
    const w = prayerTimes('2026-11-29', DEFAULT_PRAYER);
    expect(w).toEqual({ fajr: '07:04', sunrise: '08:20', dhuhr: '12:39', asr: '14:38', maghrib: '16:58', isha: '18:13' });
    const s = prayerTimes('2026-06-21', DEFAULT_PRAYER);
    // Heure d'été : lever vers 5 h 47, coucher vers 21 h 58 à Paris.
    expect(s.sunrise).toBe('05:47');
    expect(s.maghrib).toBe('21:58');
    expect(s.fajr < s.sunrise && s.isha > s.maghrib).toBe(true);
  });
  it('18° en juin à Paris (nuit jamais noire) : un horaire valide quand même', () => {
    const s = prayerTimes('2026-06-21', { ...DEFAULT_PRAYER, angle: 18 });
    expect(s.fajr).toMatch(/^\d\d:\d\d$/);
    expect(s.isha).toMatch(/^\d\d:\d\d$/);
  });
  it('les angles changent Fajr et Isha, Asr hanafite est plus tard, les ajustements comptent', () => {
    const a12 = prayerTimes('2026-11-29', DEFAULT_PRAYER);
    const a18 = prayerTimes('2026-11-29', { ...DEFAULT_PRAYER, angle: 18 });
    expect(a18.fajr < a12.fajr && a18.isha > a12.isha).toBe(true);
    expect(prayerTimes('2026-11-29', { ...DEFAULT_PRAYER, madhab: 'hanafi' }).asr > a12.asr).toBe(true);
    expect(prayerTimes('2026-11-29', { ...DEFAULT_PRAYER, adjust: { isha: 5 } }).isha).toBe('18:18');
  });
  it('prochaine prière et prière en cours', () => {
    const t = prayerTimes('2026-11-29', DEFAULT_PRAYER);
    expect(nextPrayer(t, '16:21')).toBe('maghrib');
    expect(currentPrayer(t, '16:21')).toBe('asr');
    expect(currentPrayer(t, '07:30')).toBe('fajr');
    expect(currentPrayer(t, '09:00')).toBeUndefined();
    expect(nextPrayer(t, '23:00')).toBeUndefined();
  });
  it('réglages abîmés : valeurs sûres', () => {
    expect(normalizePrayer(null)).toEqual(DEFAULT_PRAYER);
    const n = normalizePrayer({ lat: 999, angle: 7, adjust: { fajr: 99, isha: 'x' }, place: '  ' });
    expect(n.lat).toBe(DEFAULT_PRAYER.lat);
    expect(n.angle).toBe(12);
    expect(n.adjust).toEqual({ fajr: 30 });
    expect(n.place).toBe('Paris');
  });
});

describe('Données ajoutées sans rien toucher', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });
  it('les nouvelles tables sont synchronisées et sauvegardées', async () => {
    for (const t of ['media', 'thoughts', 'groceries'] as const) expect(SYNC_TABLES).toContain(t);
    await db.thoughts.put({ id: 'th1', text: 'idée', createdAt: 1, updatedAt: 1 });
    const b = await exportAll();
    expect((b.tables as any).thoughts).toHaveLength(1);
  });
  it('prières et courses préparées une seule fois, sans écraser une modification', async () => {
    await seedDefaults();
    const fajr = await db.trackers.get('tr-fajr');
    expect(fajr?.group).toBe('priere');
    await db.trackers.update('tr-fajr', { name: 'Sobh' });
    await db.groceries.update('gr-bananes', { need: true });
    await db.meta.delete('seededPrayers');
    await db.meta.delete('seededGroceries');
    await seedDefaults();
    expect((await db.trackers.get('tr-fajr'))?.name).toBe('Sobh');
    expect((await db.groceries.get('gr-bananes'))?.need).toBe(true);
    const n = DEFAULT_GROCERIES.reduce((s, [, l]) => s + l.length, 0);
    expect(await db.groceries.count()).toBe(n);
    expect(PRAYER_TRACKERS).toHaveLength(5);
  });
  it('courses : pas de porc ; conserves seulement thon et haricots verts ; identifiants uniques', () => {
    const names = DEFAULT_GROCERIES.flatMap(([, l]) => l);
    expect(names.filter((n) => /porc|jambon|lardon|bacon|saucisson|chorizo|gélatine|bonbon/i.test(n))).toEqual([]);
    expect(names.filter((n) => /boîte|conserve/i.test(n)).sort()).toEqual(['Haricots verts en boîte', 'Thon en boîte']);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });
  it('un réglage « prière » enregistré garde sa forme', async () => {
    await setSetting('prayer', { ...DEFAULT_PRAYER, angle: 15 });
    expect(normalizePrayer((await db.settings.get('prayer'))?.value).angle).toBe(15);
  });
});

describe('Films, séries, livres', () => {
  it('commencer / finir remplit les dates vides, sans écraser celles déjà là', () => {
    expect(statusPatch({}, 'encours', '2026-11-29')).toEqual({ status: 'encours', startedAt: '2026-11-29' });
    expect(statusPatch({ startedAt: '2026-10-01' }, 'fini', '2026-11-29')).toEqual({ status: 'fini', finishedAt: '2026-11-29' });
    expect(statusPatch({ startedAt: '2026-10-01', finishedAt: '2026-11-02' }, 'fini', '2026-11-29')).toEqual({ status: 'fini' });
    expect(statusPatch({}, 'envie', '2026-11-29')).toEqual({ status: 'envie' });
    expect(statusPatch({}, 'afinir', '2026-11-29')).toEqual({ status: 'afinir', startedAt: '2026-11-29' });
  });
});

describe('Random thoughts', () => {
  it('regroupées par jour, la plus récente en premier, effacées exclues', () => {
    const at = (s: string) => new Date(s).getTime();
    const g = groupThoughts([
      { id: 'a', text: 'a', createdAt: at('2026-11-28T23:50:00+01:00'), updatedAt: 0 },
      { id: 'b', text: 'b', createdAt: at('2026-11-29T00:10:00+01:00'), updatedAt: 0 },
      { id: 'c', text: 'c', createdAt: at('2026-11-29T16:21:00+01:00'), updatedAt: 0 },
      { id: 'd', text: 'd', createdAt: at('2026-11-29T17:00:00+01:00'), updatedAt: 0, deleted: true },
    ]);
    expect(g.map((x) => [x.day, x.items.map((i) => i.id).join('')])).toEqual([
      ['2026-11-29', 'cb'],
      ['2026-11-28', 'a'],
    ]);
  });
});

describe('Refonte du 29/11', () => {
  it('« + » comprend les séjours', async () => {
    const { parseQuick } = await import('../src/lib/parse');
    expect(parseQuick('Chez maman du 4 au 6 décembre', '2026-11-29')).toMatchObject({ title: 'Chez maman', date: '2026-12-04', endDate: '2026-12-06', kind: 'event' });
    expect(parseQuick('Lisbonne du 30 novembre au 2 décembre', '2026-11-29')).toMatchObject({ date: '2026-11-30', endDate: '2026-12-02' });
    expect(parseQuick('Ski du 28 décembre au 3 janvier', '2026-11-29')).toMatchObject({ date: '2026-12-28', endDate: '2027-01-03' });
    expect(parseQuick('Londres du 4/12 au 6/12', '2026-11-29')).toMatchObject({ title: 'Londres', date: '2026-12-04', endDate: '2026-12-06' });
    expect(parseQuick('Appeler maman demain 18h', '2026-11-29').endDate).toBeUndefined();
  });
  it('un séjour « Vacances et voyages » compte comme Voyage dans le journal, même chez maman', async () => {
    const { suggestFromEvent } = await import('../src/lib/bridge');
    const tr = (id: string, name: string) => ({ id, name, icon: 'x', color: '#000', order: 0, group: 'autres' as const, createdAt: 1, updatedAt: 1 });
    const trackers = [tr('tr-voyage', 'Voyage'), tr('tr-famille', 'Repas de famille')];
    const contacts = [{ id: 'pe-maman', name: 'Maman', kind: 'person' as const, icon: 'heart', color: '#000', order: 0, createdAt: 1, updatedAt: 1 }];
    const base = { id: 't', kind: 'event' as const, title: 'Chez maman', priority: 'should' as const, subtasks: [], status: 'todo' as const, date: '2026-12-04', endDate: '2026-12-06', createdAt: 1, updatedAt: 1 };
    expect(suggestFromEvent({ ...base, categoryId: 'cat-voyages' } as any, trackers, contacts)?.tracker.id).toBe('tr-voyage');
    expect(suggestFromEvent({ ...base, categoryId: 'cat-voyages' } as any, trackers, contacts)?.item.people).toEqual(['pe-maman']);
  });
  it('courses : les habituels proposés en tapant, début de mot d’abord, sans ce qui est déjà dans la liste', async () => {
    const { suggest } = await import('../src/pages/notebook/Groceries');
    const g = (id: string, name: string, need = false) => ({ id, name, aisle: 'x', need, order: 0, createdAt: 1, updatedAt: 1 });
    const all = [g('a', 'Lait'), g('b', 'Pain de mie'), g('c', 'Lessive', true), g('d', 'Chocolat au lait')];
    expect(suggest(all, 'lai').map((x) => x.name)).toEqual(['Lait', 'Chocolat au lait']);
    expect(suggest(all, 'les')).toEqual([]);
    expect(suggest(all, 'mie').map((x) => x.name)).toEqual(['Pain de mie']);
  });
  it('après minuit, on est bien le jour du calendrier (lundi 1 h 33 = lundi)', async () => {
    const { todayISO } = await import('../src/lib/dates');
    const real = Date.now;
    Date.now = () => new Date('2026-11-30T01:33:00+01:00').getTime();
    expect(todayISO()).toBe('2026-11-30');
    Date.now = () => new Date('2026-11-29T23:59:00+01:00').getTime();
    expect(todayISO()).toBe('2026-11-29');
    Date.now = () => new Date('2026-11-30T04:30:00+01:00').getTime();
    expect(todayISO()).toBe('2026-11-30');
    Date.now = real;
  });
});
