// Un voyage ou un séjour en quatre champs : où, du, au, je pars / on vient chez moi.
import { useState } from 'react';
import { create } from '../db/db';
import type { ISODate, Task } from '../db/types';
import { addDays, fmt, todayISO } from '../lib/dates';
import { closeEditor } from '../lib/ui-store';
import { Field, GrowText, Segmented, Sheet, toast } from './ui';

export function StayEditor({ start }: { start?: ISODate }) {
  const today = todayISO();
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState<ISODate>(start || today);
  const [to, setTo] = useState<ISODate>(addDays(start || today, 2));
  const [away, setAway] = useState<'away' | 'home'>('away');
  const [note, setNote] = useState('');
  const [time, setTime] = useState('');
  const nights = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

  const save = async () => {
    const t = title.trim();
    if (!t) return toast('Où vas-tu ? (ou qui vient)');
    if (to < from) return toast('Le retour est avant le départ');
    await create<Task>('tasks', {
      kind: 'event',
      title: t,
      date: from,
      endDate: to > from ? to : undefined,
      categoryId: away === 'away' ? 'cat-voyages' : 'cat-perso',
      description: note.trim() || undefined,
      time: time || undefined,
      priority: 'should',
      subtasks: [],
      status: 'todo',
    } as any);
    toast(`${t} · du ${fmt(from, 'd MMM')} au ${fmt(to, 'd MMM')}`);
    closeEditor();
  };

  return (
    <Sheet
      open
      onClose={closeEditor}
      title="Voyage ou séjour"
      footer={
        <button className="btn-primary w-full" onClick={save} data-testid="stay-save">
          Enregistrer
        </button>
      }
    >
      <div className="space-y-4" data-testid="stay-editor">
        <Segmented
          value={away}
          onChange={setAway}
          options={[
            { value: 'away', label: 'Je pars' },
            { value: 'home', label: 'On vient chez moi' },
          ]}
          className="w-full"
        />
        <input className="input text-lg" placeholder={away === 'away' ? 'Où ? Lisbonne, chez maman…' : 'Qui ? Lyna, mes cousines…'} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus aria-label="Où" data-testid="stay-title" />
        <div className="grid grid-cols-2 gap-3">
          <Field label={away === 'away' ? 'Départ' : 'Arrivée'}>
            <input
              className="input"
              type="date"
              value={from}
              onChange={(e) => {
                const v = e.target.value as ISODate;
                if (!v) return;
                // Le séjour garde sa durée quand on change le départ.
                setTo(addDays(v, Math.max(0, nights)));
                setFrom(v);
              }}
              data-testid="stay-from"
            />
          </Field>
          <Field label={away === 'away' ? 'Retour' : 'Départ'}>
            <input className="input" type="date" min={from} value={to} onChange={(e) => e.target.value && setTo(e.target.value as ISODate)} data-testid="stay-to" />
          </Field>
        </div>
        <p className="-mt-1 text-sm text-soft">{nights >= 0 ? `${nights + 1} jour${nights ? 's' : ''}` : ''}</p>
        <Field label={away === 'away' ? 'Heure de départ (facultatif)' : "Heure d'arrivée (facultatif)"}>
          <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="stay-time" />
        </Field>
        <Field label="Notes (facultatif)">
          <GrowText rows={2} placeholder="Avec qui, billets, adresse…" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
