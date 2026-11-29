// Films, séries, livres : ce que je regarde ou lis, ce qui reste à finir, ce que j'en ai pensé.
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Clapperboard, Plus, Star, Trash2, Tv } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { create, db, update } from '../../db/db';
import type { ISODate, Media } from '../../db/types';
import { diffDays, fmt, toISO, todayISO } from '../../lib/dates';
import { useToday } from '../../lib/hooks';
import { ConfirmButton, Field, GrowText, Segmented, Sheet, toast } from '../../components/ui';

export const KIND_LABEL: Record<Media['kind'], string> = { film: 'Film', serie: 'Série', livre: 'Livre' };
const KIND_ICON = { film: Clapperboard, serie: Tv, livre: BookOpen };
export const STATUS_LABEL: Record<Media['status'], string> = { encours: 'En cours', afinir: 'À finir', envie: 'Envie', fini: 'Fini', abandon: 'Abandonné' };
/** Commencé mais pas touché depuis tant de jours : on propose doucement de le ranger dans « À finir ». */
export const STALE_DAYS = 14;

type Filter = 'encours' | 'afinir' | 'envie' | 'fini';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'encours', label: 'En cours' },
  { value: 'afinir', label: 'À finir' },
  { value: 'envie', label: 'Envies' },
  { value: 'fini', label: 'Terminés' },
];

/** Passer à un statut : remplit la date de début / de fin si elle est vide (jamais écrasée). */
export function statusPatch(m: Pick<Media, 'startedAt' | 'finishedAt'>, status: Media['status'], today: ISODate): Partial<Media> {
  const p: Partial<Media> = { status };
  if ((status === 'encours' || status === 'afinir' || status === 'fini') && !m.startedAt) p.startedAt = today;
  if (status === 'fini' && !m.finishedAt) p.finishedAt = today;
  return p;
}

/** Depuis combien de jours un titre « en cours » n'a pas bougé (aucune modification). */
export function staleDays(m: Media, today: ISODate): number {
  if (m.status !== 'encours') return 0;
  return diffDays(today, toISO(new Date(m.updatedAt)));
}

export function useMedia(): Media[] {
  const r = useLiveQuery(() => db.media.toArray(), []);
  return useMemo(() => (r || []).filter((m) => !m.deleted), [r]);
}

function Stars({ value, onChange, size = 22 }: { value?: number; onChange?: (v: number | undefined) => void; size?: number }) {
  return (
    <span className="inline-flex gap-0.5" aria-label={value ? `${value} sur 5` : 'Pas de note'}>
      {[1, 2, 3, 4, 5].map((v) => {
        const on = !!value && v <= value;
        const s = <Star size={size} className={on ? 'fill-rasp text-rasp' : 'text-mauve'} strokeWidth={1.6} />;
        return onChange ? (
          <button key={v} type="button" onClick={() => onChange(value === v ? undefined : v)} aria-label={`${v} sur 5`} data-testid={`media-star-${v}`} className="p-0.5">
            {s}
          </button>
        ) : (
          <span key={v}>{s}</span>
        );
      })}
    </span>
  );
}

export function MediaShelf() {
  const today = useToday();
  const all = useMedia();
  const [filter, setFilter] = useState<Filter>('encours');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const m of all) c[m.status === 'abandon' ? 'fini' : m.status] = (c[m.status === 'abandon' ? 'fini' : m.status] || 0) + 1;
    return c;
  }, [all]);
  // Venue du journal (« Noter, résumer ») : on ouvre directement ce titre, dans le bon onglet.
  useEffect(() => {
    let id: string | null = null;
    try {
      id = sessionStorage.getItem('lp-media-focus');
      sessionStorage.removeItem('lp-media-focus');
    } catch {
      /* rien */
    }
    const m = id && all.find((x) => x.id === id);
    if (m) {
      setFilter(m.status === 'abandon' ? 'fini' : m.status);
      setOpen(m.id);
    } else if (id) {
      try {
        sessionStorage.setItem('lp-media-focus', id);
      } catch {
        /* rien */
      }
    }
  }, [all]);
  // Ce que tu as fini ces 7 derniers jours (un film vu hier soir, par exemple) reste visible en haut d'« En cours ».
  const recent = all.filter((m) => m.status === 'fini' && m.finishedAt && diffDays(today, m.finishedAt) <= 7).sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || ''));
  const list = all
    .filter((m) => (filter === 'fini' ? m.status === 'fini' || m.status === 'abandon' : m.status === filter))
    .sort((a, b) => (filter === 'fini' ? (b.finishedAt || '').localeCompare(a.finishedAt || '') : b.updatedAt - a.updatedAt));

  return (
    <div className="space-y-4" data-testid="media">
      <div className="flex items-center gap-2">
        <div className="no-scrollbar -ml-4 flex flex-1 gap-2 overflow-x-auto pl-4">
          {FILTERS.map((f) => (
            <button key={f.value} className={`chip shrink-0 ${filter === f.value ? 'chip-on' : ''}`} onClick={() => setFilter(f.value)} data-testid={`media-filter-${f.value}`}>
              {f.label}
              {counts[f.value] ? <span className="opacity-70">{counts[f.value]}</span> : null}
            </button>
          ))}
        </div>
        <button className="btn-primary shrink-0 px-3" onClick={() => setOpen('new')} aria-label="Ajouter" data-testid="media-add">
          <Plus size={18} />
        </button>
      </div>

      {filter === 'encours' && recent.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-line bg-card p-3" data-testid="media-recent">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-soft">Vu ou lu cette semaine</div>
          <div className="flex flex-wrap gap-1.5">
            {recent.map((m) => (
              <button key={m.id} className="chip" onClick={() => setOpen(m.id)} data-testid="media-recent-item">
                {m.title}
                {!m.rating && <span className="text-xs text-rasp">· à noter</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {!list.length && !(filter === 'encours' && recent.length) && (
        <p className="py-6 text-center font-serif text-[17px] italic text-soft">
          {filter === 'encours'
            ? 'Rien en cours. Un film, une série, un livre ?'
            : filter === 'afinir'
              ? 'Rien qui traîne. Bravo.'
              : filter === 'envie'
                ? 'Note ici ce que tu as envie de voir ou de lire.'
                : 'Tes films, séries et livres terminés arriveront ici.'}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {list.map((m) => {
          const I = KIND_ICON[m.kind];
          const stale = staleDays(m, today);
          return (
            <div key={m.id} className="card p-4" data-testid="media-card">
              <button className="block w-full text-left" onClick={() => setOpen(m.id)}>
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blush text-plum">
                    <I size={18} strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-serif text-lg font-semibold leading-snug text-plum">{m.title}</span>
                    <span className="block text-xs text-soft">
                      {KIND_LABEL[m.kind]}
                      {m.progress ? ` · ${m.progress}` : ''}
                      {m.status === 'abandon' ? ' · abandonné' : ''}
                      {m.startedAt && m.status !== 'fini' && m.status !== 'abandon' ? ` · depuis le ${fmt(m.startedAt, 'd MMM')}` : ''}
                      {m.finishedAt && m.status === 'fini' ? ` · fini le ${fmt(m.finishedAt, 'd MMM yyyy')}` : ''}
                    </span>
                    {m.rating ? (
                      <span className="mt-1 block">
                        <Stars value={m.rating} size={14} />
                      </span>
                    ) : null}
                    {m.summary && <span className="mt-1 line-clamp-2 block text-sm text-ink/80">{m.summary}</span>}
                  </span>
                </div>
              </button>
              {(m.status === 'encours' || m.status === 'afinir') && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/60 pt-3">
                  {stale >= STALE_DAYS && <span className="w-full text-xs text-soft">Pas touché depuis {stale} jours.</span>}
                  <button className="btn-soft px-3 py-1.5 text-xs" onClick={() => update<Media>('media', m.id, statusPatch(m, 'fini', today))} data-testid="media-done">
                    Je l'ai fini
                  </button>
                  {m.status === 'encours' ? (
                    <button className="btn-soft px-3 py-1.5 text-xs" onClick={() => update<Media>('media', m.id, { status: 'afinir' })} data-testid="media-later">
                      À finir plus tard
                    </button>
                  ) : (
                    <button className="btn-soft px-3 py-1.5 text-xs" onClick={() => update<Media>('media', m.id, { status: 'encours' })} data-testid="media-resume">
                      Je reprends
                    </button>
                  )}
                  <button className="px-2 py-1.5 text-xs text-soft" onClick={() => update<Media>('media', m.id, { status: 'abandon' })} data-testid="media-drop">
                    J'arrête
                  </button>
                </div>
              )}
              {m.status === 'envie' && (
                <div className="mt-3 border-t border-line/60 pt-3">
                  <button className="btn-soft px-3 py-1.5 text-xs" onClick={() => update<Media>('media', m.id, statusPatch(m, 'encours', today))} data-testid="media-start">
                    Je commence
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {open && <MediaEditor id={open === 'new' ? undefined : open} defaultStatus={filter === 'fini' ? 'fini' : filter} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function MediaEditor({ id, defaultStatus, onClose }: { id?: string; defaultStatus: Media['status']; onClose: () => void }) {
  const today = todayISO();
  const existing = useMedia().find((m) => m.id === id);
  const [f, setFs] = useState<Partial<Media>>(() => existing || { kind: 'serie', status: defaultStatus, ...(defaultStatus === 'envie' ? {} : statusPatch({}, defaultStatus, today)) });
  const [loaded, setLoaded] = useState(!id);
  if (id && existing && !loaded) {
    setFs(existing);
    setLoaded(true);
  }
  const setF = (x: Partial<Media>) => setFs((o) => ({ ...o, ...x }));
  const save = async () => {
    const title = f.title?.trim();
    if (!title) return toast('Donne-lui un titre');
    if (f.startedAt && f.finishedAt && f.finishedAt < f.startedAt) return toast('La fin est avant le début');
    const rec = {
      kind: f.kind || 'serie',
      title,
      status: f.status || 'encours',
      startedAt: f.startedAt || undefined,
      finishedAt: f.finishedAt || undefined,
      summary: f.summary?.trim() || undefined,
      rating: f.rating || undefined,
      progress: f.progress?.trim() || undefined,
    };
    if (existing) await update<Media>('media', existing.id, rec);
    else await create<Media>('media', rec as any);
    onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={existing ? existing.title : 'Ajouter'}
      footer={
        <div className="flex gap-2">
          {existing && (
            <ConfirmButton
              onConfirm={async () => {
                await update<Media>('media', existing.id, { deleted: true });
                onClose();
                toast(`« ${existing.title} » supprimé`, { label: 'Annuler', run: () => update<Media>('media', existing.id, { deleted: undefined }) });
              }}
            >
              <Trash2 size={16} />
            </ConfirmButton>
          )}
          <button className="btn-primary ml-auto px-6" onClick={save} data-testid="media-save">
            Enregistrer
          </button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="media-editor">
        <Segmented value={f.kind || 'serie'} onChange={(v) => setF({ kind: v })} options={(['film', 'serie', 'livre'] as const).map((k) => ({ value: k, label: KIND_LABEL[k] }))} className="w-full" />
        <input
          className="input text-lg"
          placeholder="Titre"
          value={f.title || ''}
          onChange={(e) => setF({ title: e.target.value })}
          autoFocus={!existing}
          aria-label="Titre"
          data-testid="media-title"
        />
        <div className="flex flex-wrap gap-1.5">
          {(['envie', 'encours', 'afinir', 'fini', 'abandon'] as const).map((s) => (
            <button key={s} type="button" className={`chip ${f.status === s ? 'chip-on' : ''}`} onClick={() => setF(statusPatch(f, s, today))} data-testid={`media-status-${s}`}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Commencé le">
            <input className="input" type="date" value={f.startedAt || ''} onChange={(e) => setF({ startedAt: e.target.value || undefined })} data-testid="media-start-date" />
          </Field>
          <Field label="Fini le">
            <input className="input" type="date" value={f.finishedAt || ''} onChange={(e) => setF({ finishedAt: e.target.value || undefined })} data-testid="media-end-date" />
          </Field>
        </div>
        {f.status !== 'fini' && f.status !== 'envie' && (
          <Field label="Où j'en suis">
            <input
              className="input"
              placeholder={f.kind === 'livre' ? 'ex : page 120' : f.kind === 'serie' ? 'ex : saison 2, épisode 4' : 'ex : 1 h 10'}
              value={f.progress || ''}
              onChange={(e) => setF({ progress: e.target.value })}
            />
          </Field>
        )}
        <Field label="Ma note" group>
          <Stars value={f.rating} onChange={(v) => setF({ rating: v })} />
        </Field>
        <Field label="Résumé, ce que j'en ai pensé">
          <GrowText rows={4} value={f.summary || ''} onChange={(e) => setF({ summary: e.target.value })} placeholder="L'histoire, une réplique, ce qui t'a marquée…" data-testid="media-summary" />
        </Field>
      </div>
    </Sheet>
  );
}
