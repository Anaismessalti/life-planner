import { BookHeart, CalendarClock, CheckSquare, Euro, Feather, Plane, ShoppingBasket, StickyNote } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from '../db/db';
import type { Task } from '../db/types';
import { fmt, relativeDay, todayISO } from '../lib/dates';
import { parseQuick } from '../lib/parse';
import { closeEditor, navigate, openEditor } from '../lib/ui-store';
import { Sheet, toast } from './ui';

const ITEMS = [
  { label: 'Tâche', icon: CheckSquare, run: () => openEditor({ type: 'task' }) },
  { label: 'Rendez-vous', icon: CalendarClock, run: () => openEditor({ type: 'task', defaults: { kind: 'event' } }) },
  { label: 'Voyage', icon: Plane, run: () => openEditor({ type: 'stay' }) },
  { label: 'Dépense', icon: Euro, run: () => openEditor({ type: 'expense' }) },
  { label: 'Courses', icon: ShoppingBasket, run: () => (closeEditor(), navigate('notes', 'courses')) },
  { label: 'Pensée', icon: Feather, run: () => (closeEditor(), navigate('notes', 'thoughts')) },
  { label: 'Note', icon: StickyNote, run: () => openEditor({ type: 'note' }) },
  { label: 'Ma journée', icon: BookHeart, run: () => (closeEditor(), navigate('journal', todayISO())) },
];

export function QuickAdd() {
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Sur iPhone le clavier ne s'ouvre qu'après un geste : on tente quand même le focus.
    setTimeout(() => ref.current?.focus(), 60);
  }, []);
  const today = todayISO();
  const p = text ? parseQuick(text, today) : null;
  const submit = async () => {
    if (!p?.title) return;
    await create<Task>('tasks', {
      kind: p.kind || 'task',
      title: p.title,
      date: p.date || today,
      endDate: p.endDate,
      // Un séjour où je pars (« chez maman du 4 au 6 ») compte comme voyage ; « Lyna vient… chez moi » non.
      categoryId: p.endDate && !/chez moi|vient|viennent|arrive/i.test(text) ? 'cat-voyages' : undefined,
      time: p.time,
      duration: p.duration,
      priority: p.priority || 'should',
      subtasks: [],
      status: 'todo',
    } as any);
    toast(p.endDate ? `Séjour ajouté · du ${fmt(p.date!, 'd MMM')} au ${fmt(p.endDate, 'd MMM')}` : `${p.kind === 'event' ? 'Rendez-vous ajouté' : 'Ajoutée'} · ${relativeDay(p.date || today, today)}${p.time ? ' à ' + p.time : ''}`);
    closeEditor();
  };
  return (
    <Sheet open onClose={closeEditor} title="Ajouter">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="mb-5"
      >
        <input
          ref={ref}
          className="input py-3 text-lg"
          placeholder="« Appeler maman demain 18h », « Lisbonne du 4 au 6 déc. »"
          value={text}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="done"
          data-testid="quick-input"
          aria-label="Tâche rapide"
        />
        <p className="mt-1.5 text-xs text-soft">
          {p?.endDate
            ? `Compris : séjour du ${fmt(p.date!, 'EEEE d MMMM')} au ${fmt(p.endDate, 'EEEE d MMMM')} — Entrée pour valider`
            : p && (p.date || p.time || p.priority || p.duration)
            ? `Compris : ${p.kind === 'event' ? 'rendez-vous ' : ''}${p.date ? relativeDay(p.date, today).toLowerCase() : "aujourd'hui"}${p.time ? ' à ' + p.time : ''}${p.duration ? ` · ${p.duration >= 60 ? `${Math.floor(p.duration / 60)} h${p.duration % 60 ? String(p.duration % 60).padStart(2, '0') : ''}` : `${p.duration} min`}` : ''}${p.priority === 'must' ? ' · à faire absolument' : ''} — Entrée pour valider`
            : '« ! » = à faire absolument. Le micro du clavier marche aussi.'}
        </p>
      </form>
      <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-8">
        {ITEMS.map(({ label, icon: I, run }) => (
          <button key={label} onClick={run} className="flex flex-col items-center gap-1.5 rounded-2xl border border-line bg-card p-3 text-xs font-medium text-plum transition active:scale-95" data-testid={`quick-${label}`}>
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blush">
              <I size={20} strokeWidth={1.75} />
            </span>
            {label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
