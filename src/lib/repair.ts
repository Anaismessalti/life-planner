// Réparation douce des données au démarrage : corrige les valeurs invalides sans rien supprimer.
import { db, update } from '../db/db';
import type { Project, Task } from '../db/types';
import { isISODate, isISOMonth } from './dates';

/** Retire les dates ou mois illisibles (ex. un mois tapé à la main dans Safari sur Mac) qui faisaient planter l'affichage. */
export async function repairData() {
  for (const t of await db.tasks.toArray()) {
    const fix: Partial<Task> = {};
    if (t.targetMonth && !isISOMonth(t.targetMonth)) fix.targetMonth = undefined;
    if (t.date && !isISODate(t.date)) fix.date = undefined;
    if (t.dueDate && !isISODate(t.dueDate)) fix.dueDate = undefined;
    if (typeof t.duration === 'number' && (t.duration < 0 || !isFinite(t.duration))) fix.duration = undefined;
    if (Object.keys(fix).length) await update<Task>('tasks', t.id, fix);
  }
  for (const p of await db.projects.toArray()) {
    const fix: Partial<Project> = {};
    if (p.targetMonth && !isISOMonth(p.targetMonth)) fix.targetMonth = undefined;
    if (p.startDate && !isISODate(p.startDate)) fix.startDate = undefined;
    if (p.dueDate && !isISODate(p.dueDate)) fix.dueDate = undefined;
    if (!Array.isArray(p.milestones)) fix.milestones = [];
    if (Object.keys(fix).length) await update<Project>('projects', p.id, fix);
  }
}

/** Ancienne palette prune → teinte Burgundy (01/12/2026). Seules les couleurs restées d'origine changent. */
export const BURGUNDY_RECOLOR: Record<string, string> = {
  '#A83278': '#8E1238',
  '#81265D': '#5A0F27',
  '#8E6BB0': '#9A6B86',
  '#C7A0C9': '#C9A0A8',
  '#7E2259': '#6D0F2A',
  '#9B2C6E': '#7A1631',
  '#7E5A9B': '#8A5A72',
};

export async function recolorBurgundy() {
  if (await db.meta.get('mig-burgundy-v1')) return;
  for (const table of ['trackers', 'categories', 'budgetCategories'] as const) {
    const t = (db as any)[table];
    if (!t) continue;
    for (const r of (await t.toArray()) as { id: string; color?: string; deleted?: boolean }[]) {
      const to = r.color && BURGUNDY_RECOLOR[r.color.toUpperCase()];
      if (to && !r.deleted) await update<any>(table, r.id, { color: to });
    }
  }
  await db.meta.put({ key: 'mig-burgundy-v1', value: true });
}
