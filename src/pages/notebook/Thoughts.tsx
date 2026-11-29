// Random thoughts : vider sa tête en une seconde. La date et l'heure se posent toutes seules.
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { create, db, update } from '../../db/db';
import type { Thought } from '../../db/types';
import { capitalize, fmt, relativeDay, toISO } from '../../lib/dates';
import { useToday } from '../../lib/hooks';
import { GrowText, SavedText, toast } from '../../components/ui';

const hhmm = (t: number) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Regroupe par jour (le plus récent d'abord) ; l'heure de chaque pensée vient de sa création. */
export function groupThoughts(list: Thought[]): { day: string; items: Thought[] }[] {
  const sorted = [...list].filter((t) => !t.deleted).sort((a, b) => b.createdAt - a.createdAt);
  const out: { day: string; items: Thought[] }[] = [];
  for (const t of sorted) {
    const day = toISO(new Date(t.createdAt));
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(t);
    else out.push({ day, items: [t] });
  }
  return out;
}

export function Thoughts() {
  const today = useToday();
  const raw = useLiveQuery(() => db.thoughts.toArray(), []);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [limit, setLimit] = useState(30);
  const box = useRef<HTMLTextAreaElement>(null);
  const all = useMemo(() => (raw || []).filter((t) => !t.deleted), [raw]);
  const shown = q.trim() ? all.filter((t) => norm(t.text).includes(norm(q.trim()))) : all;
  const groups = groupThoughts(shown.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit));

  const save = async () => {
    const v = text.trim();
    if (!v) return;
    await create<Thought>('thoughts', { text: v } as any);
    setText('');
    box.current?.focus();
  };
  const remove = async (t: Thought) => {
    await update<Thought>('thoughts', t.id, { deleted: true });
    setEditing(null);
    toast('Pensée effacée', { label: 'Annuler', run: () => update<Thought>('thoughts', t.id, { deleted: undefined }) });
  };

  return (
    <div className="mx-auto max-w-xl space-y-6" data-testid="thoughts">
      <div className="card space-y-2 p-4">
        <GrowText
          ref={box}
          rows={3}
          placeholder="Ce qui te passe par la tête…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              save();
            }
          }}
          aria-label="Nouvelle pensée"
          data-testid="thought-input"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-soft">Date et heure ajoutées toutes seules</span>
          <button className="btn-primary px-5 py-2 text-sm" onClick={save} disabled={!text.trim()} data-testid="thought-save">
            Poser
          </button>
        </div>
      </div>

      {all.length >= 8 && (
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-soft" />
          <input className="input pl-10" type="search" placeholder="Retrouver une pensée…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        </div>
      )}

      {!all.length && <p className="text-center font-serif text-[17px] italic text-soft">Rien encore. Écris sans réfléchir, tu reliras plus tard.</p>}

      {groups.map(({ day, items }) => (
        <section key={day} className="space-y-2">
          <h3 className="font-serif text-lg font-semibold text-plum">
            {day === today || day >= toISO(new Date(Date.now() - 6 * 864e5)) ? relativeDay(day, today) : capitalize(fmt(day, 'EEEE d MMMM yyyy'))}
          </h3>
          <ul className="space-y-2">
            {items.map((t) => (
              <li key={t.id} className="rounded-2xl bg-card/80 px-4 py-3 shadow-soft" data-testid="thought">
                <div className="mb-1 flex items-center justify-between text-xs text-soft">
                  <span className="tabular-nums" data-testid="thought-time">{hhmm(t.createdAt)}</span>
                  {editing === t.id ? (
                    <span className="flex items-center gap-3">
                      <button className="text-rasp" onClick={() => remove(t)} aria-label="Effacer" data-testid="thought-delete">
                        <Trash2 size={15} />
                      </button>
                      <button className="font-medium text-plum" onClick={() => setEditing(null)}>
                        OK
                      </button>
                    </span>
                  ) : (
                    <button className="text-soft" onClick={() => setEditing(t.id)} data-testid="thought-edit">
                      Modifier
                    </button>
                  )}
                </div>
                {editing === t.id ? (
                  <SavedText rows={2} value={t.text} onSave={(v) => v.trim() && update<Thought>('thoughts', t.id, { text: v })} aria-label="Modifier la pensée" autoFocus />
                ) : (
                  <p className="read-text text-[15px] text-ink">{t.text}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {shown.length > limit && (
        <button className="btn-soft mx-auto block" onClick={() => setLimit(limit + 30)}>
          Plus anciennes
        </button>
      )}
    </div>
  );
}
