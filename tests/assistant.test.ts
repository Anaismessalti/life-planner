// Assistant Telegram : logique pure (rappels, récap, boutons) et compatibilité avec la fusion de la synchro.
import { describe, expect, it } from 'vitest';
import type { Task } from '../src/db/types';
import { actionPatch, planMessages, recapText } from '../assistant/src/plan';
import { DEFAULT_ASSISTANT_PREFS } from '../src/lib/assistantPrefs';
import { localNow } from '../assistant/src/time';
import { mergeRecords } from '../src/lib/sync/merge';
import { materializeRecord, patchRecord } from '../src/lib/sync/stamp';
import { expandTasks, isClosed } from '../src/lib/expand';
import { fromFields, toFields } from '../assistant/src/firestore';

const prefs = { ...DEFAULT_ASSISTANT_PREFS, tz: 'Europe/Paris' };
// Lundi 30 novembre 2026, 10 h 00 à Paris (09 h 00 UTC)
const T0 = Date.UTC(2026, 10, 30, 9, 0);
const min = (n: number) => n * 60_000;
let seq = 0;
function task(p: Partial<Task>): Task {
  const t = 1_700_000_000_000 + seq++;
  return { id: `t${seq}`, kind: 'task', title: 'Tâche', priority: 'should', subtasks: [], status: 'todo', createdAt: t, updatedAt: t, _ts: {}, ...p } as Task;
}
const none = () => false;

describe('heure locale', () => {
  it('convertit en heure de Paris (hiver et été)', () => {
    expect(localNow(T0, 'Europe/Paris')).toEqual({ date: '2026-11-30', min: 600 });
    expect(localNow(Date.UTC(2026, 6, 1, 22, 30), 'Europe/Paris')).toEqual({ date: '2026-07-02', min: 30 });
  });
});

describe('rappels de tâches', () => {
  const t = task({ title: 'Rappeler la mutuelle', date: '2026-11-30', time: '10:05', remindBefore: 0 });
  it('part à l’heure prévue, pas avant', () => {
    expect(planMessages([t], undefined, prefs, T0, none).filter((m) => m.kind === 'task')).toHaveLength(0);
    const out = planMessages([t], undefined, prefs, T0 + min(5), none);
    expect(out.map((m) => m.kind)).toEqual(['task']);
    expect(out[0].text).toContain('Rappeler la mutuelle');
  });
  it('n’est envoyé qu’une fois', () => {
    const key = planMessages([t], undefined, prefs, T0 + min(5), none)[0].key;
    expect(planMessages([t], undefined, prefs, T0 + min(6), (k) => k === key)).toHaveLength(0);
  });
  it('pas de relance si la tâche est déjà cochée', () => {
    expect(planMessages([{ ...t, status: 'done' }], undefined, prefs, T0 + min(5), none)).toHaveLength(0);
  });
  it('rattrape un rappel manqué pendant 20 min, pas au-delà', () => {
    expect(planMessages([t], undefined, prefs, T0 + min(24), none)).toHaveLength(1);
    expect(planMessages([t], undefined, prefs, T0 + min(30), none)).toHaveLength(0);
  });
  it('une tâche sans rappel ne déclenche rien, sauf « absolument » à son heure', () => {
    expect(planMessages([task({ date: '2026-11-30', time: '10:05' })], undefined, prefs, T0 + min(5), none)).toHaveLength(0);
    expect(planMessages([task({ date: '2026-11-30', time: '10:05', priority: 'must' })], undefined, prefs, T0 + min(5), none)).toHaveLength(1);
    expect(planMessages([task({ date: '2026-11-30', time: '10:05', priority: 'must', remindBefore: -1 })], undefined, prefs, T0 + min(5), none)).toHaveLength(0);
  });
  it('suspendre coupe tout', () => {
    expect(planMessages([t], undefined, { ...prefs, paused: true }, T0 + min(5), none)).toHaveLength(0);
  });
  it('occurrence d’une tâche récurrente', () => {
    const s = task({ title: 'Médicament', date: '2026-11-01', time: '10:05', remindBefore: 0, recurrence: { freq: 'daily', interval: 1 } });
    const out = planMessages([s], undefined, prefs, T0 + min(5), none);
    expect(out).toHaveLength(1);
    expect(out[0].kind !== 'recap' && out[0].task.id).toBe(`${s.id}_2026-11-30`);
  });
});

describe('rappels de rendez-vous', () => {
  const kine = task({ kind: 'event', title: 'Kiné', date: '2026-11-30', time: '11:00' });
  it('délai par défaut des réglages (30 min)', () => {
    expect(planMessages([kine], undefined, prefs, T0 + min(29), none)).toHaveLength(0);
    const out = planMessages([kine], undefined, prefs, T0 + min(30), none);
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe("📅 Rappel : Kiné, aujourd'hui à 11 h (dans 30 min).");
  });
  it('délai propre au rendez-vous', () => {
    expect(planMessages([{ ...kine, remindBefore: 60 }], undefined, prefs, T0, none)).toHaveLength(1);
  });
  it('décalé : le rappel suit la nouvelle heure', () => {
    const first = planMessages([kine], undefined, prefs, T0 + min(30), none)[0].key;
    const moved = { ...kine, time: '15:00' };
    const sent = (k: string) => k === first;
    expect(planMessages([moved], undefined, prefs, T0 + min(30), sent)).toHaveLength(0);
    expect(planMessages([moved], undefined, prefs, T0 + min(270), sent)).toHaveLength(1);
  });
  it('annulé ou supprimé : plus de rappel', () => {
    expect(planMessages([{ ...kine, outcome: 'cancelled' }], undefined, prefs, T0 + min(30), none)).toHaveLength(0);
    expect(planMessages([{ ...kine, deleted: true }], undefined, prefs, T0 + min(30), none)).toHaveLength(0);
  });
  it('rappel la veille', () => {
    const tomorrow = { ...kine, date: '2026-12-01', remindBefore: 1440 };
    expect(planMessages([tomorrow], undefined, prefs, T0 + min(60), none)[0].text).toContain('demain à 11 h');
  });
});

describe('récap du matin', () => {
  const data = [
    task({ kind: 'event', title: 'kiné', date: '2026-11-30', time: '11:00' }),
    task({ kind: 'event', title: 'un dîner', date: '2026-11-30', time: '20:00' }),
    task({ title: 'rappeler la mutuelle', date: '2026-11-30', priority: 'must' }),
  ];
  it('le texte de l’exemple', () => {
    expect(recapText(data, undefined, '2026-11-30')).toBe("Aujourd'hui, tu as kiné à 11 h et un dîner à 20 h. Ta priorité : rappeler la mutuelle.");
  });
  it('mes essentiels du jour priment', () => {
    const other = task({ title: 'envoyer le dossier', date: '2026-11-30' });
    const txt = recapText([...data, other], { id: '2026-11-30', date: '2026-11-30', essentials: [other.id] } as any, '2026-11-30');
    expect(txt).toContain('Ta priorité : envoyer le dossier. Et 1 autre tâche au programme.');
  });
  it('à l’heure choisie, une fois par jour', () => {
    const p = { ...prefs, recapTime: '10:00' };
    expect(planMessages(data, undefined, p, T0 - min(1), none).some((m) => m.kind === 'recap')).toBe(false);
    expect(planMessages(data, undefined, p, T0, none)[0].kind).toBe('recap');
    expect(planMessages(data, undefined, p, T0 + min(1), (k) => k === 'recap:2026-11-30').some((m) => m.kind === 'recap')).toBe(false);
  });
  it('journée vide', () => {
    expect(recapText([], undefined, '2026-11-30')).toBe("Aujourd'hui, aucun rendez-vous.");
  });
});

describe('boutons Telegram → même tâche dans le planner', () => {
  const t = task({ title: 'Rappeler la mutuelle', date: '2026-11-30', time: '10:05', remindBefore: 0, _ts: { title: 5, status: 5, date: 5, time: 5 } });
  it('« Fait » coche la tâche, et la fusion avec la version de l’app la garde cochée', () => {
    const rec = patchRecord(t, actionPatch('done', t, prefs, T0 + min(6)), T0 + min(6)).record;
    expect(rec.status).toBe('done');
    expect(rec._ts!.status).toBeGreaterThan(t._ts!.status);
    // L'app avait modifié le titre hors ligne avant : les deux changements sont conservés.
    const app = patchRecord(t, { title: 'Appeler la mutuelle' }, T0 + min(1)).record;
    const merged = mergeRecords(app, rec);
    expect(merged.status).toBe('done');
    expect(merged.title).toBe('Appeler la mutuelle');
    expect(mergeRecords(rec, app)).toEqual(merged);
  });
  it('« Dans 1 h » décale la tâche et son rappel', () => {
    const p = actionPatch('hour', t, prefs, T0 + min(6));
    expect(p).toEqual({ date: '2026-11-30', time: '11:06' });
    const moved = patchRecord(t, p, T0 + min(6)).record;
    expect(planMessages([moved], undefined, prefs, T0 + min(66), none)).toHaveLength(1);
  });
  it('« Demain » garde l’heure', () => {
    expect(actionPatch('tomorrow', t, prefs, T0)).toEqual({ date: '2026-12-01' });
  });
  it('occurrence récurrente : créée cochée, sans écraser une version cochée ailleurs', () => {
    const s = task({ title: 'Médicament', date: '2026-11-01', time: '10:05', remindBefore: 0, recurrence: { freq: 'daily', interval: 1 } });
    const v = expandTasks([s], '2026-11-30', '2026-11-30')[0];
    const rec = materializeRecord(v, { status: 'done', doneAt: T0 }, T0);
    expect(rec.id).toBe(`${s.id}_2026-11-30`);
    expect(rec.recurrence).toBeUndefined();
    expect(isClosed(rec)).toBe(true);
    expect(expandTasks([s, rec], '2026-11-30', '2026-11-30').map((x) => x.status)).toEqual(['done']);
    // Copie de la série « ancienne » : un titre modifié ailleurs l'emporte.
    expect(rec._ts!.title).toBe(1);
  });
});

describe('format Firestore', () => {
  it('aller-retour sans perte', () => {
    const rec = { id: 'a', n: 3, f: 1.5, s: 'x', b: false, l: [1, { k: 'v' }], o: { z: null }, u: undefined };
    const { u: _u, ...expected } = rec;
    expect(fromFields(toFields(rec))).toEqual(expected);
  });
});

import { cleanRules, gmailScript, mailMatches } from '../src/lib/mailRules';
describe('e-mails importants', () => {
  const rules = cleanRules('@mutuelle.fr\nImpôts\nanna@exemple.fr\n-newsletter@mutuelle.fr');
  const cases: [string, string, boolean][] = [
    ['Ma Mutuelle <contact@mutuelle.fr>', 'Votre remboursement', true],
    ['Anna <ANNA@exemple.fr>', 'Coucou', true],
    ['DGFiP <no-reply@dgfip.finances.gouv.fr>', 'Votre avis d’impots 2026', true],
    ['Mutuelle <newsletter@mutuelle.fr>', 'Promo', false],
    ['Zara <news@zara.com>', 'Soldes', false],
    ['bob@exemple.fr', 'Salut', false],
  ];
  it('règles : adresse, domaine, mot-clé sans accents, exclusion', () => {
    for (const [from, subject, want] of cases) expect([from, mailMatches(rules, from, subject)]).toEqual([from, want]);
  });
  it('le script Gmail est du JavaScript valide et applique les mêmes règles', () => {
    const code = gmailScript('https://x.workers.dev', 'cle');
    const important = new Function(`${code}; return important;`)();
    for (const [from, subject, want] of cases) expect([from, important(rules, from, subject)]).toEqual([from, want]);
  });
});
