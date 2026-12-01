// « Mes 3 essentiels » : le matin, on garde trois tâches au plus. Tout le reste de la journée est du bonus.
import { Check, Star } from 'lucide-react';
import { useState } from 'react';
import type { DayLog, ISODate } from '../db/types';
import { PrioIcon } from './PrioIcon';
import { PRIORITY_SHORT, type TaskView } from '../lib/tasks';
import { saveLog } from '../pages/Journal';
import { Sheet } from './ui';

export const MAX_ESSENTIALS = 3;

/** Les essentiels encore valables (tâche du jour, pas supprimée). */
export function essentialsOf(log: DayLog | undefined, day: TaskView[]) {
  const ids = log?.essentials || [];
  return ids.map((id) => day.find((t) => t.id === id)).filter((t): t is TaskView => !!t && !t.deleted);
}

/** Ajoute une tâche aux essentiels d'un jour (sans dépasser 3). */
export function addEssential(date: ISODate, id: string) {
  return saveLog(date, (log) => {
    const cur = log.essentials || [];
    if (cur.includes(id) || cur.length >= MAX_ESSENTIALS) return {};
    return { essentials: [...cur, id] };
  });
}

/** Ordre proposé : urgent, puis échéance proche, puis rapide, puis le reste. */
export function suggestOrder(a: TaskView, b: TaskView) {
  const rank = (t: TaskView) => (t.priority === 'must' ? 0 : t.dueDate ? 1 : t.priority === 'should' ? 2 : 3);
  return rank(a) - rank(b) || (a.dueDate || '9').localeCompare(b.dueDate || '9');
}

export function EssentialsPicker({ today, log, candidates, onClose }: { today: ISODate; log?: DayLog; candidates: TaskView[]; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>(log?.essentials || []);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_ESSENTIALS ? s : [...s, id]));
  const save = async () => {
    await saveLog(today, { essentials: sel.length ? sel : undefined });
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Mes 3 essentiels"
      footer={
        <button className="btn-primary w-full" onClick={save} data-testid="essentials-save">
          <Check size={16} /> {sel.length ? `Garder ${sel.length === 1 ? 'cet essentiel' : `ces ${sel.length} essentiels`}` : 'Aucun essentiel aujourd’hui'}
        </button>
      }
    >
      <div className="space-y-3" data-testid="essentials-picker">
        <p className="text-sm text-soft">Si tu ne faisais que ça aujourd’hui, ta journée serait réussie. {sel.length}/{MAX_ESSENTIALS}</p>
        <div className="space-y-1.5">
          {candidates.map((t) => {
            const on = sel.includes(t.id);
            const full = !on && sel.length >= MAX_ESSENTIALS;
            return (
              <button
                key={t.id}
                className={`prio-${t.priority} flex min-h-[48px] w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left transition ${on ? 'border-transparent bg-blush' : 'border-line bg-card'} ${full ? 'opacity-40' : ''}`}
                onClick={() => toggle(t.id)}
                disabled={full}
                aria-pressed={on}
                data-testid="essential-option"
              >
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-plum bg-plum text-onaccent' : 'border-mauve'}`}>{on && <Star size={12} fill="currentColor" />}</span>
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                <span className="prio-pill shrink-0 text-[11px]">
                  <PrioIcon p={t.priority} size={11} />
                  {PRIORITY_SHORT[t.priority]}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}
