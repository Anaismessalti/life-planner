// Rappels : la liste envoyée au service (appli fermée) doit contenir chaque rappel une fois, à la bonne heure.
import { beforeEach, describe, expect, it } from 'vitest';
import { create, db, setMeta, setSetting } from '../src/db/db';
import type { Task } from '../src/db/types';
import { DEFAULT_PREFS, planReminders, type NotifPrefs } from '../src/lib/notify';
import { addDays, todayISO } from '../src/lib/dates';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});
const on: NotifPrefs = { ...DEFAULT_PREFS, enabled: true };
const local = (d: string, hhmm: string) => {
  const [y, m, day] = d.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, day, h, mi).getTime();
};
const task = (x: Partial<Task>) => create<Task>('tasks', { kind: 'task', title: 'x', priority: 'should', subtasks: [], status: 'todo', ...x } as Task);

describe('rappels planifiés', () => {
  it('rien si les notifications sont coupées', async () => {
    await task({ kind: 'event', title: 'Dentiste', date: addDays(todayISO(), 1), time: '10:00' });
    expect(await planReminders(new Date(), 7, { ...on, enabled: false })).toEqual([]);
  });

  it('rendez-vous, tâche essentielle, récaps matin/soir/semaine, prières, échéances', async () => {
    const d1 = addDays(todayISO(), 1);
    const from = new Date(local(todayISO(), '00:00'));
    await task({ kind: 'event', title: 'Dentiste', date: d1, time: '10:00', location: 'Paris 11' });
    await task({ title: 'Appeler la banque', date: d1, time: '14:30', priority: 'must' });
    await task({ title: 'Sans heure', date: d1 });
    await task({ title: 'Dossier CAF', dueDate: addDays(todayISO(), 2) });
    await task({ kind: 'event', title: 'Fait', date: d1, time: '09:00', status: 'done' });
    const list = await planReminders(from, 7, on);
    const k = (p: string) => list.filter((x) => x.key.startsWith(p));

    const rdv = k('t:').find((x) => x.title === 'Rendez-vous à 10:00')!;
    expect(rdv.at).toBe(local(d1, '09:30'));
    expect(rdv.body).toBe('Dentiste · Paris 11');
    expect(k('t:').find((x) => x.title.includes('Appeler la banque'))!.at).toBe(local(d1, '14:30'));
    expect(list.some((x) => x.body.includes('Fait') || x.title.includes('Fait'))).toBe(false);
    expect(k('t:')).toHaveLength(2);

    const morning = k(`daily:${d1}`)[0];
    expect(morning.at).toBe(local(d1, '08:00'));
    expect(morning.body).toContain('2 tâches, 1 rendez-vous (1er à 10:00 : Dentiste)');
    expect(morning.body).toContain('Essentiel : Appeler la banque');

    const evening = k(`evening:${todayISO()}`)[0];
    expect(evening.at).toBe(local(todayISO(), '21:00'));
    expect(evening.body).toContain('Demain : 2 tâches, 1 rendez-vous (1er à 10:00 : Dentiste)');

    expect(k('due:').map((x) => x.title)).toEqual(['Échéance demain', "Échéance aujourd'hui"]);
    expect(k('weekly:')).toHaveLength(1);
    expect(k('pr:').length).toBeGreaterThanOrEqual(35); // 5 prières × 7 jours
    expect(new Set(list.map((x) => x.key)).size).toBe(list.length);
    expect([...list].sort((a, b) => a.at - b.at)).toEqual(list);
  });

  it('prières à Paris dans le bon ordre, réglage « 10 min avant »', async () => {
    await setSetting('prayer', { on: true, place: 'Paris', lat: 48.8566, lng: 2.3522, angle: 12, madhab: 'shafi', adjust: {} });
    const d1 = addDays(todayISO(), 1);
    const list = (await planReminders(new Date(local(d1, '00:00')), 1, { ...on, prayersBefore: 10 })).filter((x) => x.key.startsWith('pr:') && x.key.includes(d1));
    expect(list.map((x) => x.title)).toEqual(['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']);
    for (const x of list) {
      const hhmm = /\((\d\d:\d\d)\)/.exec(x.body)![1];
      expect(x.at).toBe(local(d1, hhmm) - 10 * 60_000);
    }
  });

  it('heure ou jour changé : nouvelle clé (le rappel repart), sinon même clé', async () => {
    const d1 = addDays(todayISO(), 1);
    const t = await task({ kind: 'event', title: 'Yoga', date: d1, time: '18:00' });
    const a = (await planReminders(new Date(), 7, on)).find((x) => x.key.startsWith(`t:${t.id}`))!.key;
    const b = (await planReminders(new Date(), 7, on)).find((x) => x.key.startsWith(`t:${t.id}`))!.key;
    await db.tasks.update(t.id, { time: '19:00' });
    const c = (await planReminders(new Date(), 7, on)).find((x) => x.key.startsWith(`t:${t.id}`))!.key;
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it('réglages partagés entre appareils, ancien réglage de l’appareil repris', async () => {
    const { getPrefs } = await import('../src/lib/notify');
    await setMeta('notifPrefs', { enabled: true, dailyTime: '07:30' });
    expect((await getPrefs()).dailyTime).toBe('07:30');
    await setSetting('notifPrefs', { ...on, dailyTime: '09:00' });
    expect((await getPrefs()).dailyTime).toBe('09:00');
    expect((await getPrefs()).evening).toBe(true);
  });
});
