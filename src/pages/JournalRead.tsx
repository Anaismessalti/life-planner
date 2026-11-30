// « Relire » : le fil de ses journées, comme un carnet qu'on feuillette. Tout le texte, en entier, et une recherche.
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Camera, Heart, PenLine, Search, Sparkles, Sprout, Trophy, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useDayPhoto } from '../components/Memories';
import { Empty } from '../components/ui';
import { db } from '../db/db';
import type { Contact, DayLog, ISODate, Tracker } from '../db/types';
import { capitalize, fmt } from '../lib/dates';
import { MOODS } from '../lib/journal';
import { readDay, rereadDays, splitMatches, type ReadDay } from '../lib/reread';
import { navigate } from '../lib/ui-store';

const PAGE = 15;

function Hl({ text, q }: { text: string; q: string }) {
  return (
    <>
      {splitMatches(text, q).map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded bg-[#F5DFEC] px-0.5 text-plum">
            {p.s}
          </mark>
        ) : (
          <span key={i}>{p.s}</span>
        ),
      )}
    </>
  );
}

function Photo({ date }: { date: ISODate }) {
  const p = useDayPhoto(date);
  if (!p) return null;
  return <img src={p.data} alt="" loading="lazy" className="max-h-72 w-full rounded-2xl object-cover" data-testid="read-photo" />;
}

/** Une zone colorée et délimitée, avec son petit titre. */
function Zone({ title, icon, tint, children, testid }: { title: string; icon: ReactNode; tint: string; children: ReactNode; testid?: string }) {
  return (
    <section className="rounded-2xl border p-3" style={{ background: `${tint}1F`, borderColor: `${tint}55` }} data-testid={testid}>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: tint }}>
        {icon}
        {title}
      </div>
      {children}
    </section>
  );
}

function DayCard({ d, q, photo }: { d: ReadDay; q: string; photo: boolean }) {
  const mood = d.mood ? MOODS[d.mood - 1] : undefined;
  const tone = mood?.color || '#C69AC6';
  const list = (lines: string[]) =>
    lines.map((l, i) => (
      <p key={i} className="read-text text-[15px] text-ink">
        <span className="mr-1.5 font-serif font-semibold" style={{ color: 'inherit', opacity: 0.6 }}>
          {i + 1}.
        </span>
        <Hl text={l} q={q} />
      </p>
    ));
  return (
    <article className="overflow-hidden rounded-3xl border border-line bg-card shadow-soft" data-testid="read-day">
      {/* En-tête façon page de calendrier : la couleur suit l'humeur du jour. */}
      <header className="relative flex items-center gap-3 px-4 py-3 text-white" style={{ background: `linear-gradient(120deg, ${tone}, ${tone}CC 55%, #F1B6CA)` }}>
        <span className="sr-only">{capitalize(fmt(d.date, 'EEEE d MMMM yyyy'))}</span>
        <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-white/90 text-[#4F0A1A] shadow-soft">
          <span className="text-[10px] font-semibold uppercase leading-none tracking-wider">{fmt(d.date, 'EEE')}</span>
          <span className="font-serif text-2xl font-bold leading-none">{fmt(d.date, 'd')}</span>
        </div>
        <div className="min-w-0 flex-1">
          {d.title ? (
            <h3 className="truncate font-serif text-xl font-semibold leading-tight">
              <Hl text={d.title} q={q} />
            </h3>
          ) : (
            <div className="font-serif text-lg italic leading-tight">{mood ? mood.line : 'une page de ma vie'}</div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {mood && <span className="rounded-full bg-white/90 px-2.5 py-0.5 font-serif text-sm italic text-[#4F0A1A]">{mood.label}</span>}
          {d.hendaye && <span className="rounded-full bg-[#443025] px-2 py-0.5 text-[10px] font-semibold tracking-widest text-white">HENDAYE</span>}
        </div>
      </header>

      <div className="space-y-3 p-3.5" style={{ background: `linear-gradient(180deg, ${tone}14, transparent 60%)` }}>
        {d.highlight && (
          <div className="relative rotate-[-0.6deg] rounded-2xl bg-[#FFF3C4] px-4 pb-3 pt-4 text-[#5F420A] shadow-soft" data-testid="read-highlight">
            <span className="absolute -top-1 left-4 font-serif text-4xl leading-none text-[#E9B730]">“</span>
            <p className="read-text font-serif text-[18px] italic">
              <Hl text={d.highlight} q={q} />
            </p>
          </div>
        )}
        {photo && <Photo date={d.date} />}
        {d.text && (
          <div
            className="rounded-2xl border border-line px-4 py-3"
            style={{ backgroundColor: 'rgb(var(--c-card))', backgroundImage: 'repeating-linear-gradient(transparent 0 27px, rgb(var(--c-line) / 0.7) 27px 28px)', backgroundPositionY: '10px' }}
          >
            <p className="read-text text-[16px] leading-7 text-ink" data-testid="read-text">
              <Hl text={d.text} q={q} />
            </p>
          </div>
        )}
        {d.comments.length > 0 && (
          <div className="space-y-2" data-testid="read-comments">
            {d.comments.map((c) => (
              <div key={c.trackerId} className="rounded-2xl border-l-4 px-3 py-2" style={{ borderLeftColor: c.color, background: `${c.color}1A` }}>
                <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: c.color }}>
                  {c.name}
                  {c.with.length > 0 && <span className="font-medium normal-case tracking-normal text-soft"> · {c.with.join(', ')}</span>}
                </div>
                <p className="read-text text-[15px] text-ink">
                  <Hl text={c.detail} q={q} />
                </p>
              </div>
            ))}
          </div>
        )}
        {(d.grateful.length > 0 || d.amazing.length > 0) && (
          <div className="grid gap-2 sm:grid-cols-2">
            {d.grateful.length > 0 && (
              <Zone title="Gratitude" icon={<Heart size={12} />} tint="#D37BA7" testid="read-grateful">
                {list(d.grateful)}
              </Zone>
            )}
            {d.amazing.length > 0 && (
              <Zone title="Belles choses" icon={<Sparkles size={12} />} tint="#9B2C6E">
                {list(d.amazing)}
              </Zone>
            )}
          </div>
        )}
        {d.better && (
          <Zone title="Pour faire encore mieux" icon={<Sprout size={12} />} tint="#6F8A3E">
            <p className="read-text text-[15px] text-ink">
              <Hl text={d.better} q={q} />
            </p>
          </Zone>
        )}
        {d.win && (
          <Zone title="Réussite de la semaine" icon={<Trophy size={12} />} tint="#C98A12">
            <p className="read-text text-[15px] text-ink">
              <Hl text={d.win} q={q} />
            </p>
          </Zone>
        )}
        {d.acts.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-testid="read-acts">
            {d.acts.map((a, i) => (
              <span key={i} className="rounded-full px-2.5 py-1 text-[12px] font-medium text-white" style={{ background: a.color }}>
                {a.name}
              </span>
            ))}
          </div>
        )}
        <button className="btn-ghost -ml-2 py-1 text-xs" onClick={() => navigate('journal', d.date)} data-testid="read-open">
          <PenLine size={14} /> Compléter cette journée
        </button>
      </div>
    </article>
  );
}

export function JournalRead({
  logs,
  trackers,
  contacts,
  surprise = 0,
  onCloseSurprise,
}: {
  logs: DayLog[];
  trackers: Tracker[];
  contacts: Contact[];
  surprise?: number;
  onCloseSurprise?: () => void;
}) {
  const [q, setQ] = useState('');
  const query = useDeferredValue(q);
  const [onlyPhotos, setOnlyPhotos] = useState(false);
  const [shown, setShown] = useState(PAGE);
  // Seulement les identifiants (pas les images) : léger, même après des mois de photos.
  const photoIds = useLiveQuery(async () => new Set((await db.photos.toCollection().primaryKeys()) as string[]), [], new Set<string>());
  const days = useMemo(() => {
    const tr = new Map(trackers.map((t) => [t.id, t]));
    const ct = new Map(contacts.map((c) => [c.id, c.name]));
    return logs
      .filter((l) => !l.deleted)
      .map((l) =>
        readDay(
          l,
          (id) => tr.get(id),
          (id) => ct.get(id),
        ),
      );
  }, [logs, trackers, contacts]);
  const found = useMemo(() => rereadDays(days, query, onlyPhotos ? (d) => photoIds.has(d.date) : undefined), [days, query, onlyPhotos, photoIds]);
  const visible = found.slice(0, shown);
  // « Un souvenir au hasard » : une journée écrite tirée au sort, différente de la précédente si possible.
  const all = useMemo(() => rereadDays(days), [days]);
  const [pick, setPick] = useState<ReadDay | undefined>();
  useEffect(() => {
    if (!surprise || !all.length) return setPick(undefined);
    setPick((prev) => {
      const pool = all.length > 1 ? all.filter((d) => d.date !== prev?.date) : all;
      return pool[Math.floor(Math.random() * pool.length)];
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [surprise]);
  let month = '';
  return (
    <div className="mx-auto max-w-2xl space-y-4" data-testid="journal-read">
      {surprise > 0 && !all.length && <p className="rounded-2xl bg-blush px-4 py-3 text-sm text-plum">Écris quelques journées, et je t'en ressortirai une au hasard.</p>}
      {pick && (
        <div className="space-y-2 rounded-[28px] p-2.5" style={{ background: 'linear-gradient(135deg, #F1B6CA, #C69AC6 55%, #BAC29E)' }} data-testid="read-surprise-card">
          <div className="flex items-center justify-between px-1.5">
            <span className="font-serif text-lg font-semibold italic text-[#443025]">Un souvenir au hasard</span>
            <button
              className="rounded-full bg-white/80 p-1.5 text-plum"
              onClick={() => {
                setPick(undefined);
                onCloseSurprise?.();
              }}
              aria-label="Fermer le souvenir"
            >
              <X size={16} />
            </button>
          </div>
          <DayCard d={pick} q="" photo={photoIds.has(pick.date)} />
        </div>
      )}
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-soft" />
        <input
          className="input pl-10 pr-10"
          type="search"
          placeholder="Un mot, un prénom, un lieu…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setShown(PAGE);
          }}
          aria-label="Chercher dans mon journal"
          data-testid="read-search"
        />
        {q && (
          <button className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-soft" onClick={() => setQ('')} aria-label="Effacer">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-soft" data-testid="read-count">
          {found.length} {found.length > 1 ? 'journées' : 'journée'}
          {query ? ` avec « ${query.trim()} »` : ' écrites'}
        </span>
        <button className={`chip text-xs ${onlyPhotos ? 'chip-on' : ''}`} onClick={() => setOnlyPhotos(!onlyPhotos)} aria-pressed={onlyPhotos} data-testid="read-photos">
          <Camera size={13} /> Avec photo
        </button>
      </div>
      {!found.length && (
        <Empty icon={<BookOpen size={20} />}>{query ? 'Aucune journée ne contient ces mots.' : 'Tes notes, tes moments forts et les commentaires de tes activités apparaîtront ici, en entier.'}</Empty>
      )}
      {visible.map((d) => {
        const m = d.date.slice(0, 7);
        const head = m !== month;
        month = m;
        return (
          <div key={d.date} className="space-y-3">
            {head && (
              <h2 className="flex items-center gap-3 pt-3">
                <span className="rounded-full bg-plum px-4 py-1.5 font-serif text-lg font-semibold text-onaccent shadow-soft">{capitalize(fmt(d.date, 'MMMM yyyy'))}</span>
                <span className="h-px flex-1 bg-gradient-to-r from-mauve to-transparent" />
              </h2>
            )}
            <DayCard d={d} q={query} photo={photoIds.has(d.date)} />
          </div>
        );
      })}
      {found.length > shown && (
        <button className="btn-soft w-full" onClick={() => setShown(shown + PAGE)} data-testid="read-more">
          Voir les journées d’avant ({found.length - shown})
        </button>
      )}
    </div>
  );
}
