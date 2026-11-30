// Sauvegardes : un fichier abîmé ne doit jamais rien supprimer, ni localement ni à la synchronisation.
import { beforeEach, describe, expect, it } from 'vitest';
import { create, db, getSetting, setSetting, update } from '../src/db/db';
import type { DayLog, Task } from '../src/db/types';
import { checkBackup, describeBackup, exportAll, importBackup, undoImport } from '../src/lib/backup';
import { mergeRecords } from '../src/lib/sync/merge';

const task = (p: Partial<Task>) => create<Task>('tasks', { kind: 'task', title: 'T', priority: 'should', subtasks: [], status: 'todo', ...p } as any);
const snapshot = async () => ({
  tasks: await db.tasks.toArray(),
  settings: await db.settings.toArray(),
  daylogs: await db.daylogs.toArray(),
  expenses: await db.expenses.toArray(),
  outbox: await db.outbox.toArray(),
});
const backupOf = (tables: Record<string, unknown>) => JSON.stringify({ app: 'life-planner', version: 1, exportedAt: '2026-11-01T10:00:00.000Z', tables });

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await task({ id: 'kine', title: 'Rappeler la kiné', date: '2026-11-30' });
  await task({ id: 'loyer', title: 'Payer le loyer', priority: 'must', date: '2026-12-05' });
  await setSetting('quotes', ['Fais-le pour toi']);
  await create<DayLog>('daylogs', { id: '2026-11-29', date: '2026-11-29', items: [{ trackerId: 'tr-resto', detail: 'avec Léa' }], feelings: [{ id: 'hendaye', level: 2 }] } as any);
});

describe('import d’une sauvegarde abîmée', () => {
  it('une table dont les lignes n’ont plus d’identifiant : refus total, données et file de synchro intactes', async () => {
    const before = await snapshot();
    // Reproduction du cas relu : tâches abîmées (sans id) + une seule tâche valide.
    const bad = backupOf({ tasks: [{ title: 'Payer le loyer' }, { kind: 'task', title: 'x' }, { id: 'kine', kind: 'task', title: 'Rappeler la kiné', priority: 'should', subtasks: [], status: 'todo', createdAt: 1 }] });
    await expect(importBackup(bad)).rejects.toThrow(/abîmée.*rien n'a été modifié/s);
    expect(await snapshot()).toEqual(before);
    expect((await db.tasks.get('loyer'))!.deleted).toBeUndefined();
    expect(await db.meta.get('preImportBackup')).toBeUndefined(); // aucune écriture du tout
  });

  it('le message nomme la table et le problème', () => {
    try {
      checkBackup(backupOf({ tasks: [{ title: 'a' }, { title: 'b' }], expenses: [{ id: 'e1', date: '2026-11-02' }] }));
      throw new Error('aurait dû échouer');
    } catch (e: any) {
      expect(e.problems).toEqual(['« Tâches et rendez-vous » : 2 lignes abîmées (sans identifiant).', '« Dépenses » : montant manquant (1 élément).']);
    }
  });

  it('une table qui n’est pas une liste, des doublons, un JSON coupé ou une autre version : refus', async () => {
    const before = await snapshot();
    for (const text of [
      backupOf({ tasks: { kine: {} } }),
      backupOf({ tasks: null }),
      backupOf({ tasks: [{ id: 'a', kind: 'task', title: 'A' }, { id: 'a', kind: 'task', title: 'B' }] }),
      backupOf({ tasks: [] }).slice(0, 40),
      JSON.stringify({ app: 'life-planner', version: 7, tables: {} }),
      JSON.stringify({ app: 'autre', version: 1, tables: {} }),
    ]) {
      await expect(importBackup(text)).rejects.toThrow(/rien n'a été modifié/i);
      expect(() => describeBackup(text)).toThrow();
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe('table vide, table absente', () => {
  it('table volontairement vide : elle vide la table (annonce avant) ; table absente : rien n’y est touché', async () => {
    const text = backupOf({ tasks: [] }); // pas de « settings » ni de « daylogs » : ancienne sauvegarde
    const d = describeBackup(text);
    expect(d.emptied).toEqual(['Tâches et rendez-vous']);
    expect(d.untouched).toContain('Réglages et personnalisations');
    expect(d.untouched).toContain('Journal');
    await importBackup(text);
    expect((await db.tasks.toArray()).every((t) => t.deleted)).toBe(true);
    expect(await getSetting('quotes', [])).toEqual(['Fais-le pour toi']);
    expect((await db.daylogs.get('2026-11-29'))!.feelings).toEqual([{ id: 'hendaye', level: 2 }]);
  });
});

describe('restauration valide', () => {
  it('restaure tout, personnalisations comprises, puis « Annuler » remet l’état d’avant', async () => {
    const backup = JSON.stringify(await exportAll());
    // Ce qui change après la sauvegarde
    await update<Task>('tasks', 'kine', { title: 'Kiné (modifié)' });
    await task({ id: 'nouvelle', title: 'Nouvelle tâche' });
    await setSetting('quotes', ['Autre']);
    await update<DayLog>('daylogs', '2026-11-29', { items: [{ trackerId: 'tr-resto', detail: 'avec Léa' }, { trackerId: 'tr-spm' }] as any });

    const n = await importBackup(backup);
    expect(n).toBe(4);
    expect((await db.tasks.get('kine'))!.title).toBe('Rappeler la kiné');
    expect((await db.tasks.get('nouvelle'))!.deleted).toBe(true);
    expect(await getSetting('quotes', [])).toEqual(['Fais-le pour toi']);
    expect((await db.daylogs.get('2026-11-29'))!.items).toEqual([{ trackerId: 'tr-resto', detail: 'avec Léa' }]);
    expect((await db.outbox.toArray()).length).toBeGreaterThanOrEqual(4);

    await undoImport();
    expect((await db.tasks.get('kine'))!.title).toBe('Kiné (modifié)');
    expect((await db.tasks.get('nouvelle'))!.deleted).toBeFalsy();
    expect(await getSetting('quotes', [])).toEqual(['Autre']);
  });

  it('la restauration l’emporte aussi à la synchro : une activité ajoutée ailleurs après la sauvegarde ne revient pas', async () => {
    const backup = JSON.stringify(await exportAll());
    await update<DayLog>('daylogs', '2026-11-29', { items: [{ trackerId: 'tr-resto', detail: 'avec Léa' }, { trackerId: 'tr-spm' }] as any, text: 'ajouté après' });
    const remote = (await db.daylogs.get('2026-11-29'))!; // ce que le serveur a reçu avant la restauration
    await importBackup(backup);
    const local = (await db.daylogs.get('2026-11-29'))!;
    const merged = mergeRecords(local, remote);
    expect(merged.items).toEqual([{ trackerId: 'tr-resto', detail: 'avec Léa' }]);
    expect(merged.text).toBeUndefined();
  });

  it('les anciennes sauvegardes de démonstration (sans dates de création partout) passent la vérification', () => {
    const r = (id: string, o: object) => ({ id, ...o });
    const c = checkBackup(backupOf({ tasks: [r('a', { kind: 'event', title: 'Dentiste', subtasks: [] })], projects: [r('p', { title: 'Déménagement', milestones: [] })], expenses: [r('e', { amount: -25, date: '2026-10-14' })], daylogs: [r('2026-11-01', { date: '2026-11-01', items: [] })] }));
    expect(c.count).toBe(4);
  });
});
