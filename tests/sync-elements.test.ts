// Synchro : deux appareils modifient la même liste (activités d'une journée, étapes…) sans être connectés.
import { beforeEach, describe, expect, it } from 'vitest';
import { create, db, update } from '../src/db/db';
import type { DayLog } from '../src/db/types';
import { mergeRecords } from '../src/lib/sync/merge';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

const ids = (l: DayLog) => l.items.map((i) => i.trackerId).sort();
const day = '2026-11-29';

/** Simule un 2e appareil : une copie de l'enregistrement, modifiée à part, puis relue. */
async function fork(): Promise<DayLog> {
  return structuredClone((await db.daylogs.get(day))!);
}
async function onOther(base: DayLog, patch: Partial<DayLog>): Promise<DayLog> {
  // On rejoue la modification sur la copie, dans la même base, puis on restaure l'original.
  const mine = (await db.daylogs.get(day))!;
  await db.daylogs.put(base);
  const out = (await update<DayLog>('daylogs', day, patch))!;
  await db.daylogs.put(mine);
  return out;
}

describe('fusion élément par élément', () => {
  it('iPhone coche Café, Mac coche Ciné hors ligne : les deux restent, dans les deux sens', async () => {
    await create<DayLog>('daylogs', { id: day, date: day, items: [{ trackerId: 'tr-bureau' }] } as any);
    const base = await fork();
    const phone = (await update<DayLog>('daylogs', day, { items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-cafe' }] }))!;
    const mac = await onOther(base, { items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-cine' }] });
    expect(ids(mergeRecords(phone, mac))).toEqual(['tr-bureau', 'tr-cafe', 'tr-cine']);
    expect(ids(mergeRecords(mac, phone))).toEqual(['tr-bureau', 'tr-cafe', 'tr-cine']);
  });

  it('un retrait sur un appareil n’est pas annulé par l’autre qui n’y a pas touché', async () => {
    await create<DayLog>('daylogs', { id: day, date: day, items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-sport' }] } as any);
    const base = await fork();
    const phone = (await update<DayLog>('daylogs', day, { items: [{ trackerId: 'tr-bureau' }] }))!;
    const mac = await onOther(base, { items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-sport' }, { trackerId: 'tr-cafe' }] });
    expect(ids(mergeRecords(phone, mac))).toEqual(['tr-bureau', 'tr-cafe']);
    expect(ids(mergeRecords(mac, phone))).toEqual(['tr-bureau', 'tr-cafe']);
  });

  it('le même élément modifié des deux côtés : la modification la plus récente gagne', async () => {
    await create<DayLog>('daylogs', { id: day, date: day, items: [{ trackerId: 'tr-resto' }] } as any);
    const base = await fork();
    const mac = await onOther(base, { items: [{ trackerId: 'tr-resto', detail: 'avec Léa' }] });
    await new Promise((r) => setTimeout(r, 5));
    const phone = (await update<DayLog>('daylogs', day, { items: [{ trackerId: 'tr-resto', detail: 'avec Léa et Rym' }] }))!;
    expect(mergeRecords(phone, mac).items).toEqual([{ trackerId: 'tr-resto', detail: 'avec Léa et Rym' }]);
    expect(mergeRecords(mac, phone).items).toEqual([{ trackerId: 'tr-resto', detail: 'avec Léa et Rym' }]);
  });

  it('décocher puis recocher plus tard : l’activité revient', async () => {
    await create<DayLog>('daylogs', { id: day, date: day, items: [{ trackerId: 'tr-cafe' }] } as any);
    const base = await fork();
    const mac = await onOther(base, { items: [] });
    await new Promise((r) => setTimeout(r, 5));
    await update<DayLog>('daylogs', day, { items: [] });
    const phone = (await update<DayLog>('daylogs', day, { items: [{ trackerId: 'tr-cafe' }] }))!;
    expect(ids(mergeRecords(phone, mac))).toEqual(['tr-cafe']);
    expect(ids(mergeRecords(mac, phone))).toEqual(['tr-cafe']);
  });

  it('fusionner deux fois donne le même résultat (les appareils convergent)', async () => {
    await create<DayLog>('daylogs', { id: day, date: day, items: [], feelings: [] } as any);
    const base = await fork();
    const phone = (await update<DayLog>('daylogs', day, { items: [{ trackerId: 'tr-cafe' }], feelings: [{ id: 'hendaye', level: 2 }] }))!;
    const mac = await onOther(base, { items: [{ trackerId: 'tr-cine' }], feelings: [{ id: 'tired', level: 1 }] });
    const a = mergeRecords(phone, mac);
    const b = mergeRecords(mac, phone);
    expect(JSON.stringify({ ...a, updatedAt: 0 })).toEqual(JSON.stringify({ ...mergeRecords(a, b), updatedAt: 0 }));
    expect(a.items).toEqual(b.items);
    expect(a.feelings).toEqual(b.feelings);
    expect(a.feelings!.map((f) => f.id).sort()).toEqual(['hendaye', 'tired']);
  });

  it('une ancienne journée sans horodatage par élément garde ses activités face à un ajout récent', () => {
    const old: DayLog = { id: day, date: day, items: [{ trackerId: 'tr-bureau' }], createdAt: 1000, updatedAt: 1000, _ts: { items: 1000 } };
    const fresh: DayLog = { id: day, date: day, items: [{ trackerId: 'tr-bureau' }, { trackerId: 'tr-cafe' }], createdAt: 1000, updatedAt: 2000, _ts: { items: 2000 }, _el: { items: { 'tr-bureau': 1000, 'tr-cafe': 2000 } } };
    const other: DayLog = { id: day, date: day, items: [{ trackerId: 'tr-sport' }], createdAt: 900, updatedAt: 1500, _ts: { items: 1500 } };
    expect(ids(mergeRecords(old, fresh))).toEqual(['tr-bureau', 'tr-cafe']);
    expect(ids(mergeRecords(other, fresh))).toEqual(['tr-bureau', 'tr-cafe', 'tr-sport']);
  });
});
