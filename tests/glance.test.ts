import { describe, expect, it } from 'vitest';
import type { Contact, DayLog, Tracker } from '../src/db/types';
import { glance } from '../src/lib/glance';

process.env.TZ = 'Europe/Paris';
const L = (date: string, extra: Partial<DayLog> = {}): DayLog => ({ id: date, date, items: [], createdAt: 1, updatedAt: 1, ...extra });
const tr = (id: string, group: Tracker['group']): Tracker => ({ id, name: id, icon: 'x', color: '#000', order: 0, group, createdAt: 1, updatedAt: 1 });
const trackers = [
  tr('tr-teletravail', 'journee'),
  tr('tr-bureau', 'journee'),
  tr('tr-conge', 'journee'),
  tr('tr-voyage', 'journee'),
  tr('tr-weekend', 'journee'),
  tr('tr-diner', 'sorties'),
  tr('tr-verre', 'sorties'),
  tr('tr-cafe', 'sorties'),
  tr('tr-appel', 'social'),
  tr('tr-sport', 'moi'),
];
const contacts: Contact[] = [{ id: 'lea', name: 'Léa', kind: 'person', order: 0, createdAt: 1, updatedAt: 1 } as Contact];

describe('Mon mois en jours', () => {
  const logs = [
    L('2026-11-02', { items: [{ trackerId: 'tr-teletravail' }, { trackerId: 'tr-diner', people: ['lea'] }] }),
    L('2026-11-03', { items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-verre' }, { trackerId: 'tr-sport' }] }),
    L('2026-11-04', { items: [{ trackerId: 'tr-teletravail' }, { trackerId: 'tr-appel' }, { trackerId: 'tr-cafe', alone: true }] }),
    L('2026-11-05', { items: [{ trackerId: 'tr-voyage' }], sleep: { where: 'away' } }),
    L('2026-11-06', { items: [{ trackerId: 'tr-conge' }, { trackerId: 'tr-cafe', people: ['lea'] }], mood: 5 }),
    L('2026-11-07', { mood: 2 }),
    L('2026-11-08', { items: [{ trackerId: 'tr-sport' }], deleted: true }),
  ];
  const g = glance(logs, trackers, contacts, '2026-11-01', '2026-11-30', '2026-12-02');

  it('compte en jours sur les 30 jours du mois, sans inventer les jours non notés', () => {
    expect(g.total).toBe(30);
    expect(g.elapsed).toBe(30);
    expect(g.noted).toBe(6);
    // Le 1er est avant la première utilisation : ni « vide » ni « non ».
    expect(g.before).toBe(1);
    expect(g.untyped).toBe(1);
    expect(g.cells.get('2026-11-08')).toBe('empty');
  });

  it('un seul type par jour : congé + voyage = vacances, avec le détail', () => {
    const k = Object.fromEntries(g.dayKinds.map((x) => [x.id, x.days]));
    expect(k).toEqual({ remote: 2, office: 1, holiday: 2 });
    expect(g.dayKinds.find((x) => x.id === 'holiday')!.sub).toBe('dont 1 jour en voyage');
  });

  it('vu du monde : personne notée ou sortie à plusieurs, jamais un appel ni une sortie en solo', () => {
    const rows = Object.fromEntries(g.rows.flatMap((x) => x.rows).map((r) => [r.id, r]));
    expect([...rows.seen.dates].sort()).toEqual(['2026-11-02', '2026-11-03', '2026-11-06']);
    expect(rows.seen.sub).toBe('surtout Léa');
    expect(rows.outings.days).toBe(4);
    expect(rows.outings.sub).toBe('3 restos et cafés · 1 bars et fêtes');
    expect(rows.sport.days).toBe(1);
    expect(rows.away.days).toBe(1);
    expect(rows.good.days).toBe(1);
    expect(rows.good.sub).toBe('1 journée plus difficile');
    expect(rows.love).toBeUndefined();
  });

  it('la phrase résume sans rien inventer', () => {
    expect(g.sentence).toBe('3 jours de travail dont 2 en télétravail, 2 de vacances, 3 avec du monde, 4 de sorties et 1 de sport.');
  });

  it('mois en cours : les jours à venir ne comptent pas', () => {
    const d = glance(logs, trackers, contacts, '2026-12-01', '2026-12-31', '2026-12-02');
    expect(d.total).toBe(31);
    expect(d.elapsed).toBe(2);
    expect(d.cells.get('2026-12-10')).toBe('future');
  });
});
