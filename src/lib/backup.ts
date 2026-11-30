import { repairData } from './repair';
import { db, getMeta, now, setMeta } from '../db/db';
import { SYNC_TABLES, type BaseRecord, type TableName, type Task } from '../db/types';
import { addMonths, monthEnd, monthOf, todayISO } from './dates';
import { financeOccurrencesIn, INCOME_TYPE_LABEL } from './finance';
import { PRIORITY_LABEL } from './tasks';
import { elementKey, isKeyedList } from './sync/elements';

export interface Backup {
  app: 'life-planner';
  version: 1;
  exportedAt: string;
  tables: Record<string, BaseRecord[]>;
}

export async function exportAll(): Promise<Backup> {
  const tables: Record<string, BaseRecord[]> = {};
  for (const t of SYNC_TABLES) tables[t] = await db.table_(t).toArray();
  return { app: 'life-planner', version: 1, exportedAt: new Date().toISOString(), tables };
}

export function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function downloadBackup() {
  const b = await exportAll();
  download(`life-planner-sauvegarde-${todayISO()}.json`, JSON.stringify(b), 'application/json');
  await setMeta('lastBackup', Date.now());
}

/** Nom des tables tel qu'il apparaît à l'écran, pour expliquer un problème de sauvegarde. */
export const TABLE_LABEL: Record<TableName, string> = {
  tasks: 'Tâches et rendez-vous',
  categories: 'Catégories',
  projects: 'Projets',
  incomes: 'Revenus',
  fixedExpenses: 'Dépenses fixes',
  payments: 'Prélèvements et versements',
  expenses: 'Dépenses',
  budgetCategories: 'Catégories du budget',
  savings: 'Épargne',
  collections: 'Rubriques des notes',
  notes: 'Notes',
  settings: 'Réglages et personnalisations',
  trackers: 'Activités du journal',
  daylogs: 'Journal',
  contacts: 'Proches et lieux',
  photos: 'Photos du jour',
  media: 'Films et livres',
  thoughts: 'Pensées en vrac',
  groceries: 'Courses',
};

export type TableState = 'ok' | 'empty' | 'absent';
export interface BackupCheck {
  data: Backup;
  at: string;
  /** Éléments (non supprimés) qui seront restaurés. */
  count: number;
  /** Par table : présente, volontairement vide (elle videra la table) ou absente (ancienne sauvegarde, la table n'est pas touchée). */
  tables: Record<TableName, TableState>;
}

export class BackupError extends Error {
  constructor(
    message: string,
    public problems: string[] = [],
  ) {
    super(message);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown) => typeof v === 'string';

/** Champs indispensables d'un élément non supprimé : sans eux l'écran ne peut pas l'afficher. */
function rowProblem(name: TableName, r: Record<string, unknown>): string | undefined {
  if (r.deleted !== undefined && typeof r.deleted !== 'boolean') return 'marque de suppression illisible';
  if (r.createdAt !== undefined && !isNum(r.createdAt)) return 'date de création illisible';
  if (r.deleted) return undefined;
  switch (name) {
    case 'tasks':
      if (r.kind !== 'task' && r.kind !== 'event') return 'type (tâche ou rendez-vous) manquant';
      if (!isStr(r.title)) return 'titre manquant';
      if (r.subtasks !== undefined && !Array.isArray(r.subtasks)) return 'sous-tâches illisibles';
      break;
    case 'expenses':
      if (!isNum(r.amount)) return 'montant manquant';
      if (!isStr(r.date)) return 'date manquante';
      break;
    case 'daylogs':
      if (!isStr(r.date)) return 'date manquante';
      if (r.items !== undefined && !Array.isArray(r.items)) return 'activités illisibles';
      break;
    case 'projects':
      if (!isStr(r.title)) return 'titre manquant';
      break;
  }
  return undefined;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * Vérifie TOUTE la sauvegarde avant la moindre écriture.
 * Une table abîmée (pas une liste, lignes sans identifiant, doublons, champs indispensables manquants) fait refuser
 * l'import entier : sinon les éléments « manquants » seraient pris pour des suppressions et partiraient en synchronisation.
 */
export function checkBackup(text: string): BackupCheck {
  let data: Backup;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError("Ce fichier n'est pas une sauvegarde valide (il est illisible ou incomplet). Rien n'a été modifié.");
  }
  if (!isObj(data) || data.app !== 'life-planner' || !isObj(data.tables))
    throw new BackupError("Ce fichier n'est pas une sauvegarde de Plan & Bloom. Rien n'a été modifié.");
  if (data.version !== 1) throw new BackupError("Cette sauvegarde vient d'une version inconnue de l'app. Rien n'a été modifié.");
  const problems: string[] = [];
  const tables = {} as Record<TableName, TableState>;
  let count = 0;
  for (const name of SYNC_TABLES) {
    const rows = (data.tables as Record<string, unknown>)[name];
    const label = TABLE_LABEL[name];
    if (rows === undefined) {
      tables[name] = 'absent';
      continue;
    }
    if (!Array.isArray(rows)) {
      problems.push(`« ${label} » n'est pas une liste lisible.`);
      continue;
    }
    tables[name] = rows.length ? 'ok' : 'empty';
    const ids = new Set<string>();
    let noId = 0;
    let dup = 0;
    const bad = new Map<string, number>();
    for (const r of rows) {
      if (!isObj(r) || typeof r.id !== 'string' || !r.id) {
        noId++;
        continue;
      }
      if (ids.has(r.id)) dup++;
      ids.add(r.id);
      const p = rowProblem(name, r);
      if (p) bad.set(p, (bad.get(p) || 0) + 1);
      else if (!r.deleted) count++;
    }
    if (noId) problems.push(`« ${label} » : ${plural(noId, 'ligne abîmée', 'lignes abîmées')} (sans identifiant).`);
    if (dup) problems.push(`« ${label} » : ${plural(dup, 'élément en double', 'éléments en double')}.`);
    for (const [p, n] of bad) problems.push(`« ${label} » : ${p} (${plural(n, 'élément', 'éléments')}).`);
  }
  if (problems.length)
    throw new BackupError(`Cette sauvegarde est abîmée : rien n'a été modifié et tes données actuelles sont intactes.\n${problems.join('\n')}`, problems);
  const at = isStr(data.exportedAt) ? data.exportedAt : '';
  return { data, at, count, tables };
}

/** Ce que contient une sauvegarde, pour la montrer avant de restaurer (lève une erreur claire si elle est abîmée). */
export function describeBackup(text: string): { at: string; count: number; emptied: string[]; untouched: string[] } {
  const c = checkBackup(text);
  const names = (s: TableState) => SYNC_TABLES.filter((n) => c.tables[n] === s).map((n) => TABLE_LABEL[n]);
  return { at: c.at, count: c.count, emptied: names('empty'), untouched: names('absent') };
}

/** Revenir à l'état d'avant la dernière restauration. */
export async function undoImport(): Promise<boolean> {
  const pre = await getMeta<{ data: Backup } | null>('preImportBackup', null);
  if (!pre?.data) return false;
  const text = JSON.stringify(pre.data);
  await importBackup(text);
  return true;
}

export function lastBackup() {
  return getMeta<number | null>('lastBackup', null);
}

/** Horodatages d'une liste à éléments restaurée : présents = maintenant, connus mais absents = retirés maintenant. */
function restoreElements(value: unknown, known: (Record<string, number> | undefined)[], t: number): Record<string, number> | undefined {
  if (!isKeyedList(value)) return undefined;
  const out: Record<string, number> = {};
  for (const k of known) for (const key of Object.keys(k || {})) out[key] = -t;
  for (const e of (value as unknown[]) || []) out[elementKey(e)!] = t;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Restaure une sauvegarde : remplace les données actuelles.
 * Le fichier est vérifié en entier AVANT toute écriture : s'il est abîmé, rien ne change (données, file de synchronisation).
 * Une table vide dans le fichier vide la table ; une table absente (ancienne sauvegarde) n'est pas touchée.
 * Les enregistrements sont ré-horodatés (champs ET éléments des listes) pour que la restauration l'emporte
 * aussi sur les autres appareils synchronisés.
 */
export async function importBackup(text: string): Promise<number> {
  const { data, tables } = checkBackup(text);
  // Filet de sécurité : l'état actuel est gardé sur l'appareil avant d'être remplacé (pour « Annuler »).
  // Si cette copie est impossible (plus de place), on ne remplace rien.
  const before = await exportAll();
  try {
    await db.meta.put({ key: 'preImportBackup', value: { at: Date.now(), data: before } });
  } catch {
    throw new BackupError("Pas assez de place sur l'appareil pour garder une copie de sécurité : rien n'a été remplacé.");
  }
  const t = now();
  let count = 0;
  await db.transaction('rw', [...SYNC_TABLES.map((n) => db.table_(n)), db.outbox], async () => {
    for (const name of SYNC_TABLES) {
      // Une table absente du fichier (ancienne sauvegarde) est laissée telle quelle (jamais effacée)
      if (tables[name] === 'absent') continue;
      const incoming = data.tables[name] as BaseRecord[];
      const ids = new Set(incoming.map((r) => r.id));
      const table = db.table_(name as TableName);
      const current = new Map((await table.toArray()).map((r) => [r.id, r]));
      for (const cur of current.values()) {
        if (!ids.has(cur.id) && !cur.deleted) {
          const ts = { ...(cur._ts || {}), deleted: t };
          const rec = { ...cur, deleted: true, updatedAt: t, _ts: ts };
          await table.put(rec);
          await db.outbox.put({ key: `${name}/${rec.id}`, table: name, id: rec.id, updatedAt: t });
        }
      }
      for (const r of incoming) {
        const cur = current.get(r.id);
        const ts: Record<string, number> = {};
        // Tous les champs connus (du fichier ET de la version actuelle) : un champ absent du fichier l'emporte
        // aussi ailleurs, sinon l'ancienne valeur reviendrait à la synchronisation.
        const fields = new Set([...Object.keys(r), ...Object.keys(cur || {}), ...Object.keys(cur?._ts || {}), ...Object.keys(r._ts || {}), 'deleted']);
        for (const k of fields) if (!['id', 'createdAt', 'updatedAt', '_ts', '_el'].includes(k)) ts[k] = t;
        const el: Record<string, Record<string, number>> = {};
        for (const f of new Set([...Object.keys(r._el || {}), ...Object.keys(cur?._el || {}), ...Object.keys(r).filter((k) => Array.isArray((r as any)[k]))])) {
          const s = restoreElements((r as any)[f], [r._el?.[f], cur?._el?.[f]], t);
          if (s) el[f] = s;
        }
        const { _el: _drop, ...rest } = r;
        const rec = { ...rest, updatedAt: t, _ts: ts, ...(Object.keys(el).length ? { _el: el } : {}) };
        await table.put(rec);
        await db.outbox.put({ key: `${name}/${rec.id}`, table: name, id: rec.id, updatedAt: t });
        if (!r.deleted) count++;
      }
    }
  });
  await repairData();
  return count;
}

export async function deleteEverything() {
  await db.delete();
  try {
    localStorage.clear();
  } catch {}
}

// ---------- CSV (séparateur « ; » et BOM : s'ouvre directement dans Excel / Numbers en français) ----------
function csv(rows: (string | number | undefined)[][]) {
  const esc = (v: string | number | undefined) => {
    if (v === undefined || v === null) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\ufeff' + rows.map((r) => r.map(esc).join(';')).join('\n');
}

export async function exportTasksCSV() {
  const tasks = (await db.tasks.toArray()).filter((t) => !t.deleted);
  const cats = new Map((await db.categories.toArray()).map((c) => [c.id, c.name]));
  const projects = new Map((await db.projects.toArray()).map((p) => [p.id, p.title]));
  const rows = [
    ['Titre', 'Type', 'Date', 'Heure', 'Durée (min)', 'Échéance', 'Mois visé', 'Priorité', 'Statut', 'Catégorie', 'Projet', 'Récurrente', 'Date initiale', 'Nombre de reports', 'Description'],
    ...tasks.map((t: Task) => [
      t.title,
      t.kind === 'event' ? 'Rendez-vous' : 'Tâche',
      t.date,
      t.time,
      t.duration,
      t.dueDate,
      t.targetMonth,
      PRIORITY_LABEL[t.priority],
      t.outcome ? ({ happened: 'A eu lieu', cancelled: 'Annulé', noshow: 'Pas pu y aller', dropped: 'Plus nécessaire', skipped: 'Passée' } as const)[t.outcome] : t.status === 'done' ? 'Terminée' : 'À faire',
      t.categoryId ? cats.get(t.categoryId) : '',
      t.projectId ? projects.get(t.projectId) : '',
      t.recurrence ? 'Oui' : '',
      t.originalDate,
      t.postponeHistory?.length || '',
      t.description,
    ]),
  ];
  download(`life-planner-taches-${todayISO()}.csv`, csv(rows), 'text/csv;charset=utf-8');
}

export async function exportFinanceCSV() {
  const data = {
    incomes: (await db.incomes.toArray()).filter((x) => !x.deleted),
    fixed: (await db.fixedExpenses.toArray()).filter((x) => !x.deleted),
    payments: await db.payments.toArray(),
  };
  const expenses = (await db.expenses.toArray()).filter((x) => !x.deleted);
  const cats = new Map((await db.budgetCategories.toArray()).map((c) => [c.id, c.name]));
  const m = monthOf(todayISO());
  const occ = financeOccurrencesIn(data, `${addMonths(m, -24)}-01`, monthEnd(addMonths(m, 2)));
  const incomeType = new Map(data.incomes.map((i) => [i.id, INCOME_TYPE_LABEL[i.type]]));
  const rows: (string | number | undefined)[][] = [
    ['Date', 'Type', 'Libellé', 'Catégorie', 'Montant prévu (€)', 'Montant confirmé (€)', 'Statut'],
    ...occ.map((o) => [
      o.date,
      o.refType === 'income' ? `Revenu (${incomeType.get(o.refId)})` : 'Dépense fixe',
      o.label,
      o.budgetCategoryId ? cats.get(o.budgetCategoryId) : '',
      o.refType === 'income' ? o.planned : -o.planned,
      o.confirmed === undefined ? undefined : o.refType === 'income' ? o.confirmed : -o.confirmed,
      o.confirmed === undefined ? 'Non confirmé' : o.refType === 'income' ? 'Reçu' : 'Payé',
    ]),
    ...expenses.map((e) => [e.date, 'Dépense variable', e.note || '', e.budgetCategoryId ? cats.get(e.budgetCategoryId) : '', -e.amount, -e.amount, 'Payé']),
  ];
  rows.splice(1, rows.length - 1, ...rows.slice(1).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  download(`life-planner-finances-${todayISO()}.csv`, csv(rows), 'text/csv;charset=utf-8');
}
