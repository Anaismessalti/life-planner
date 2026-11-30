// Dans le journal : quel film ou quelle série j'ai vu. Le titre rejoint « Films & livres », où je complète ensuite.
import { useLiveQuery } from 'dexie-react-hooks';
import { Clapperboard, Plus, Tv } from 'lucide-react';
import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { db, update } from '../db/db';
import type { DayItem, ISODate, Media } from '../db/types';
import { navigate } from '../lib/ui-store';
import { linkWatched, normTitle, watchToast } from '../lib/watch';
import { Segmented, toast } from './ui';

const norm = normTitle;

export function WatchPicker({
  date,
  item,
  filmOnly,
  onChange,
  flushRef,
}: {
  date: ISODate;
  item: DayItem;
  filmOnly?: boolean;
  onChange: (p: Partial<DayItem>) => void;
  /** « OK » du panneau : un titre tapé mais pas encore validé avec + est enregistré quand même. */
  flushRef?: MutableRefObject<(() => Promise<boolean>) | null>;
}) {
  const [kind, setKind] = useState<'film' | 'serie'>(item.media?.kind || 'film');
  const [text, setText] = useState('');
  const media = useLiveQuery(() => db.media.toArray(), [], [] as Media[]);
  const linked = item.media && media.find((m) => m.id === item.media!.id && !m.deleted);
  const k = filmOnly ? 'film' : kind;
  // D'abord ce qui est en cours ou à voir, puis le reste ; filtré par ce qu'on tape.
  const sugg = useMemo(() => {
    const q = norm(text);
    const rank = (m: Media) => (m.status === 'encours' ? 0 : m.status === 'afinir' ? 1 : m.status === 'envie' ? 2 : 3);
    return media
      .filter((m) => !m.deleted && m.kind === k && (!q || norm(m.title).includes(q)))
      .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
      .slice(0, 6);
  }, [media, k, text]);
  const pick = async (title: string) => {
    if (!title.trim()) return;
    const m = await linkWatched(title, k, date);
    onChange({ media: m });
    setText('');
    toast(watchToast(m.title, k, (await db.media.get(m.id))?.status));
  };
  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = item.media || !text.trim() ? null : async () => (await pick(text), true);
    return () => {
      flushRef.current = null;
    };
  });
  const sub = 'text-[11px] font-medium uppercase tracking-wider text-soft';

  if (item.media)
    return (
      <div className="space-y-2 rounded-2xl bg-card p-3" data-testid="watch-linked">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blush text-plum">{item.media.kind === 'film' ? <Clapperboard size={17} /> : <Tv size={17} />}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-serif text-lg font-semibold text-plum">{linked?.title || item.media.title}</div>
            <div className="text-xs text-soft">
              {item.media.kind === 'film' ? 'Film' : 'Série'} · {linked?.status === 'fini' ? 'rangé dans Vus' : linked?.status === 'encours' ? 'dans En cours' : 'dans Films & livres'}
            </div>
          </div>
          <button className="text-xs text-soft underline" onClick={() => onChange({ media: undefined })} data-testid="watch-change">
            Changer
          </button>
        </div>
        {linked && item.media.kind === 'serie' && (
          <input
            className="input py-2 text-sm"
            placeholder="Où j'en suis : saison 2, épisode 4…"
            defaultValue={linked.progress || ''}
            onBlur={(e) => e.target.value.trim() !== (linked.progress || '') && update<Media>('media', linked.id, { progress: e.target.value.trim() || undefined })}
            data-testid="watch-progress"
          />
        )}
        {linked && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(['encours', 'fini'] as const).map((s) => (
              <button
                key={s}
                className={`chip text-xs ${linked.status === s ? 'chip-on' : ''}`}
                onClick={() => update<Media>('media', linked.id, s === 'fini' ? { status: 'fini', finishedAt: linked.finishedAt || date } : { status: 'encours' })}
                aria-pressed={linked.status === s}
              >
                {s === 'fini' ? 'Fini' : 'En cours'}
              </button>
            ))}
            <button
              className="ml-auto text-xs font-medium text-rasp"
              onClick={() => {
                try {
                  sessionStorage.setItem('lp-media-focus', linked.id);
                } catch {
                  /* rien */
                }
                navigate('notes', 'films');
              }}
              data-testid="watch-complete"
            >
              Noter, résumer →
            </button>
          </div>
        )}
      </div>
    );

  return (
    <div className="space-y-2" data-testid="watch-picker">
      <div className={sub}>Qu'est-ce que tu as vu ?</div>
      {!filmOnly && (
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'film', label: 'Film' },
            { value: 'serie', label: 'Série' },
          ]}
          className="w-full"
        />
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          pick(text);
        }}
      >
        <input
          className="input min-w-0 flex-1"
          placeholder={k === 'film' ? 'Titre du film' : 'Titre de la série'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          data-testid="watch-title"
          autoComplete="off"
        />
        <button type="submit" className="btn-primary shrink-0 px-3" aria-label="Ajouter le titre" data-testid="watch-add">
          <Plus size={18} />
        </button>
      </form>
      {sugg.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {sugg.map((m) => (
            <button key={m.id} className="chip text-sm" onClick={() => pick(m.title)} data-testid={`watch-sugg-${m.id}`}>
              {m.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
