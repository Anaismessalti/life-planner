import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Dices, MapPin, Plus, Settings as Cog, Trash2, User } from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { GrowText, SavedText, Segmented, Sheet, toast } from '../components/ui';
import { JournalRead } from './JournalRead';
import { create, db, update } from '../db/db';
import type { Contact, DayItem, DayLog, ISODate, Tracker } from '../db/types';
import { addDays, capitalize, fmt, isISODate, range, relativeDay, weekStart } from '../lib/dates';
import { eur, parseAmount } from '../lib/finance';
import { useToday } from '../lib/hooks';
import { COLORS, Icon } from '../lib/icons';
import { GROUP_COLOR, GROUP_LABEL, GROUP_ORDER, MOODS } from '../lib/journal';
import { WatchPicker } from '../components/WatchPicker';
import { DAY_TYPES, DAY_TYPE_LABEL, OUTING_FAMILIES, SLEPT_LABEL, WHERE_LABEL, dayType, familyOf, isOuting, isWeekend, vibeOf, whereOf, type SleptAt, type Where } from '../lib/lifemap';
import { FEELINGS, FEELING_BY_ID, FEELING_ZONES, FORMS, formOf, setJournalExpense, zoneOf, type FeelingZone } from '../lib/lifeforms';
import { FiveMinuteCard, SleepCard } from './JournalWell';
import { DayMemoryFields } from '../components/Memories';
import { eveningDone, fmjFilled, morningDone } from '../lib/wellbeing';
import { navigate, useRoute } from '../lib/ui-store';

// Les statistiques (le plus gros morceau) se chargent seulement quand on ouvre « Mes stats ».
const AnalyticsView = lazy(() => import('./Analytics').then((m) => ({ default: m.AnalyticsView })));

const EMPTY: never[] = [];

export function useTrackers(): Tracker[] {
  const all = useLiveQuery(() => db.trackers.orderBy('order').toArray(), [], EMPTY);
  return useMemo(() => all.filter((t) => !t.deleted), [all]);
}
export function useDayLogs(): DayLog[] {
  const all = useLiveQuery(() => db.daylogs.toArray(), [], EMPTY);
  return useMemo(() => all.filter((l) => !l.deleted), [all]);
}
export function useContacts(): Contact[] {
  const all = useLiveQuery(() => db.contacts.orderBy('order').toArray(), [], EMPTY);
  return useMemo(() => all.filter((c) => !c.deleted), [all]);
}

export async function addContact(name: string, kind: Contact['kind'], existing: Contact[]): Promise<Contact> {
  const clean = name.trim().replace(/^./, (c) => c.toUpperCase());
  const dup = existing.find((c) => c.kind === kind && c.name.toLowerCase() === clean.toLowerCase());
  if (dup) return dup;
  const order = Math.max(0, ...existing.map((c) => c.order)) + 1;
  return create<Contact>('contacts', {
    name: clean,
    kind,
    icon: kind === 'place' ? 'martini' : 'users',
    color: COLORS[order % COLORS.length],
    order,
  } as any);
}

/**
 * Modifie la journée à partir de son état ENREGISTRÉ (et pas de l'écran) : les modifications rapides
 * s'enchaînent dans l'ordre, sans qu'un toucher n'efface le précédent.
 */
let chain: Promise<unknown> = Promise.resolve();
export function saveLog(date: ISODate, patch: Partial<DayLog> | ((cur: DayLog) => Partial<DayLog>)) {
  chain = chain
    .then(async () => {
      // Lecture et écriture dans la même transaction : une synchronisation ne peut pas se glisser entre les deux.
      await db.transaction('rw', db.daylogs, db.outbox, async () => {
        const found = await db.daylogs.get(date);
        const cur: DayLog =
          found && !found.deleted
            ? found
            : ({
                id: date,
                date,
                items: [],
                createdAt: 0,
                updatedAt: 0,
              } as DayLog);
        const p = typeof patch === 'function' ? patch(cur) : patch;
        if (!Object.keys(p).length) return;
        if (!found) {
          // Journée nouvelle sur cet appareil : seuls les champs saisis sont « récents » ; la liste vide par défaut
          // ne doit jamais effacer les activités notées sur un autre appareil.
          await create<DayLog>('daylogs', { id: date, date, items: [], ...p } as any, { fresh: Object.keys(p), baseTs: 1 });
        } else if (found.deleted) {
          await update<DayLog>('daylogs', date, {
            items: [],
            ...p,
            deleted: undefined,
          } as Partial<DayLog>);
        } else {
          // Seulement ce qui change : le reste de la journée garde ses horodatages.
          await update<DayLog>('daylogs', date, p);
        }
      });
    })
    .catch((e) => console.error('Journal', e));
  return chain;
}

/** Petite perle de couleur, de plus en plus lumineuse avec l'humeur. */
export function MoodOrb({ color, level, size = 30 }: { color: string; level: number; size?: number }) {
  return (
    <span
      aria-hidden
      className="block shrink-0 rounded-full"
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 32% 30%, #fff ${4 + level * 3}%, ${color}${level >= 3 ? '' : 'cc'} 72%)`,
        boxShadow: `0 0 ${level * 3}px ${color}${level >= 4 ? '99' : '44'}`,
      }}
    />
  );
}

/**
 * Humeur du jour : un ruban de couleur (du gris pluie au framboise) sur lequel on fait glisser une perle,
 * ou qu'on touche directement. Le mot choisi s'affiche en grand, la carte prend la teinte de l'humeur.
 * Toucher à nouveau l'humeur choisie l'efface.
 */
export function MoodPicker({ date, value, size = 'md' }: { date: ISODate; value?: number; size?: 'sm' | 'md' }) {
  const [drag, setDrag] = useState<number | undefined>();
  const moved = useRef(false);
  const ribbon = useRef<HTMLDivElement>(null);
  const shown = drag ?? value;
  const sel = MOODS.find((m) => m.value === shown);
  const at = (clientX: number) => {
    const r = ribbon.current!.getBoundingClientRect();
    return Math.min(5, Math.max(1, Math.floor(((clientX - r.left) / r.width) * 5) + 1));
  };
  const commit = (v: number | undefined) => saveLog(date, { mood: v });
  const sm = size === 'sm';
  return (
    <div
      className="rounded-3xl px-3.5 pb-3 pt-3 transition-colors duration-500"
      style={{
        background: sel ? `linear-gradient(135deg, ${sel.color}2e, ${sel.color}0f 70%)` : 'rgba(199,160,201,0.10)',
      }}
      data-testid="mood-picker"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="shrink-0 text-[10px] font-medium uppercase tracking-[0.2em] text-soft">Today feels</span>
        {sel ? (
          <span className={`truncate font-serif font-semibold italic leading-none text-plum ${sm ? 'text-[22px]' : 'text-[28px]'}`} data-testid="mood-word">
            {sel.label}
          </span>
        ) : (
          <span className="truncate font-serif text-[15px] italic text-soft" data-testid="mood-word">
            slide the pearl
          </span>
        )}
      </div>
      {sel && <p className="mt-1 truncate text-right font-serif text-[13px] italic text-soft">{sel.line}</p>}
      <div
        ref={ribbon}
        className={`relative mt-2 touch-none select-none rounded-full ${sm ? 'h-9' : 'h-11'}`}
        style={{
          background: `linear-gradient(90deg, ${MOODS.map((m) => m.color).join(', ')})`,
          boxShadow: 'inset 0 1px 3px rgba(56,35,50,0.18)',
        }}
        role="radiogroup"
        aria-label="Humeur du jour"
        onPointerDown={(e) => {
          ribbon.current!.setPointerCapture(e.pointerId);
          moved.current = false;
          setDrag(at(e.clientX));
        }}
        onPointerMove={(e) => {
          if (drag === undefined) return;
          const v = at(e.clientX);
          if (v !== drag) ((moved.current = true), setDrag(v));
        }}
        onPointerUp={(e) => {
          if (drag === undefined) return;
          const v = at(e.clientX);
          setDrag(undefined);
          // Un simple toucher sur l'humeur déjà choisie l'efface ; un glissement la garde.
          commit(!moved.current && v === value ? undefined : v);
        }}
        onPointerCancel={() => setDrag(undefined)}
      >
        {MOODS.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={value === m.value}
            aria-label={m.label}
            className="absolute inset-y-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white"
            style={{ left: `${(m.value - 1) * 20}%`, width: '20%' }}
            // Le pointeur est géré par le ruban ; le clavier (Entrée, Espace) passe par ici.
            onClick={(e) => e.detail === 0 && commit(value === m.value ? undefined : m.value)}
            data-testid={`mood-${m.value}`}
          >
            <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/70" />
          </button>
        ))}
        {sel && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 rounded-full transition-[left] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]"
            style={{
              left: `${(sel.value - 0.5) * 20}%`,
              width: sm ? 30 : 38,
              height: sm ? 30 : 38,
              transform: 'translate(-50%, -50%)',
              background: `radial-gradient(circle at 32% 28%, #fff 0 18%, ${sel.color} 75%)`,
              border: '2.5px solid #fff',
              boxShadow: `0 2px 10px ${sel.color}aa, 0 0 0 4px ${sel.color}33`,
            }}
            data-testid="mood-pearl"
          />
        )}
      </div>
      <div className="mt-1.5 grid grid-cols-5 text-center font-serif text-[12px] italic">
        {MOODS.map((m) => (
          <span key={m.value} className={m.value === shown ? 'font-semibold text-plum' : 'text-soft/80'}>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * États du jour. HENDAYE a sa place à part, en haut. Les autres états sont rangés sur une carte à deux axes
 * (énergie haute / basse × agréable / difficile) : on touche la zone qui ressemble à sa journée, puis les mots.
 * Toucher un mot une fois = léger, deux = moyen, trois = fort, quatre = retiré.
 */
export function FeelingsPicker({ date, value, part = 'all' }: { date: ISODate; value?: DayLog['feelings']; part?: 'all' | 'hendaye' | 'zones' }) {
  const cur = value || [];
  const [zone, setZone] = useState<FeelingZone | null>(() => {
    const first = cur.find((c) => c.id !== 'hendaye');
    return first ? zoneOf(first.id) : null;
  });
  const tap = (id: string) =>
    saveLog(date, (log) => {
      const list = log.feelings || [];
      const f = list.find((x) => x.id === id);
      if (!f) return { feelings: [...list, { id, level: 1 }] };
      if (f.level >= 3) return { feelings: list.filter((x) => x.id !== id) };
      return {
        feelings: list.map((x) => (x.id === id ? { ...x, level: x.level + 1 } : x)),
      };
    });
  const dots = (level: number, cls = 'bg-white') => (
    <span className="flex gap-0.5" aria-hidden>
      {[1, 2, 3].map((i) => (
        <span key={i} className={`h-1.5 w-1.5 rounded-full ${cls} ${i <= level ? '' : 'opacity-30'}`} />
      ))}
    </span>
  );
  const chip = (f: (typeof FEELINGS)[number], testid: string) => {
    const on = cur.find((x) => x.id === f.id);
    return (
      <button
        key={f.id}
        onClick={() => tap(f.id)}
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1.5 font-serif text-[15px] italic transition active:scale-95 ${
          on ? 'border-transparent text-white shadow-soft' : 'border-line bg-card text-plum'
        }`}
        style={on ? { background: f.color } : undefined}
        aria-pressed={!!on}
        aria-label={`${f.label}${on ? `, intensité ${on.level} sur 3` : ''}`}
        data-testid={testid}
      >
        {f.label}
        {on && dots(on.level)}
      </button>
    );
  };
  const hend = cur.find((x) => x.id === 'hendaye');
  const HEND_WORD = ['', 'un peu', 'bien', 'totale'];
  const others = cur.map((c) => FEELING_BY_ID.get(c.id)).filter((f): f is (typeof FEELINGS)[number] => !!f && f.id !== 'hendaye');
  const outside = others.filter((f) => zoneOf(f.id) !== zone);
  return (
    <div className="space-y-3" data-testid={part === 'hendaye' ? 'feelings-hendaye' : 'feelings'}>
      {part !== 'zones' && (
        <button
          onClick={() => tap('hendaye')}
          className={`flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left transition active:scale-[0.98] ${
            hend ? 'text-white shadow-lift' : 'border border-dashed border-plum/30 text-plum'
          }`}
          style={
            hend
              ? {
                  background: 'linear-gradient(120deg, rgb(var(--c-hero)) 0%, rgb(var(--c-hero)) 45%, rgb(var(--c-hero2)) 100%)',
                }
              : undefined
          }
          aria-pressed={!!hend}
          aria-label={`HENDAYE${hend ? `, intensité ${hend.level} sur 3` : ''}`}
          data-testid="feeling-hendaye"
        >
          <span>
            <span className="block text-[15px] font-semibold tracking-[0.28em]">HENDAYE</span>
            <span className={`block text-[11px] ${hend ? 'text-white/75' : 'text-soft'}`}>{hend ? `HENDAYE ${HEND_WORD[hend.level]}` : 'lendemain de soirée'}</span>
          </span>
          {hend ? dots(hend.level) : null}
        </button>
      )}
      {part !== 'hendaye' && (
        <>
          <div>
            <div className="mb-1 flex justify-between px-1 text-[10px] uppercase tracking-[0.14em] text-soft">
              <span>agréable</span>
              <span>difficile</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {FEELING_ZONES.map((z) => {
                const picked = others.filter((f) => zoneOf(f.id) === z.id);
                const open = zone === z.id;
                return (
                  <button
                    key={z.id}
                    onClick={() => setZone(open ? null : z.id)}
                    className={`relative min-h-[76px] rounded-2xl p-3 text-left transition active:scale-[0.98] ${open ? 'shadow-lift ring-2 ring-white/80' : ''}`}
                    style={{
                      background: `linear-gradient(135deg, ${z.from}, ${z.to}${open ? '' : 'bb'})`,
                      color: z.ink,
                    }}
                    aria-expanded={open}
                    data-testid={`feelings-zone-${z.id}`}
                  >
                    <span className="block font-serif text-[17px] font-semibold italic leading-tight">{z.label}</span>
                    <span className="mt-0.5 block text-[10px] opacity-80">{z.hint}</span>
                    {picked.length > 0 && (
                      <span className="mt-1.5 flex flex-wrap gap-1" data-testid={`feelings-zone-${z.id}-count`}>
                        {picked.map((f) => (
                          <span key={f.id} className="rounded-full bg-white/70 px-1.5 font-serif text-[11px] italic">
                            {f.label}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {zone ? (
            <div className="flex flex-wrap gap-1.5" data-testid="feelings-words">
              {FEELINGS.filter((f) => f.id !== 'hendaye' && zoneOf(f.id) === zone).map((f) => chip(f, `feeling-${f.id}`))}
            </div>
          ) : null}
          {outside.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2">
              <span className="text-[11px] text-soft">Aussi aujourd'hui :</span>
              {outside.map((f) => chip(f, `feeling-on-${f.id}`))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function JournalPage() {
  const today = useToday();
  const { param } = useRoute();
  const [tab, setTab] = useState<'day' | 'fmj' | 'read' | 'stats'>(param === 'stats' ? 'stats' : param === 'fmj' ? 'fmj' : param === 'read' ? 'read' : 'day');
  const [surprise, setSurprise] = useState(0);
  const [date, setDate] = useState<ISODate>(isISODate(param) && param! <= today ? param! : today);
  const trackers = useTrackers();
  const contacts = useContacts();
  const logs = useDayLogs();
  const log = logs.find((l) => l.id === date);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (param === 'stats') setTab('stats');
    else if (param === 'read') setTab('read');
    else if (param === 'fmj') {
      setTab('fmj');
      setDate(today);
    } else if (isISODate(param) && param <= today) {
      setTab('day');
      setDate(param);
    }
  }, [param]);

  return (
    <div className="space-y-6" ref={topRef}>
      <header className="anim-rise flex items-start justify-between gap-3">
        <div>
          <p className="label">Mon journal</p>
          <h1 className="h-title text-4xl">{tab === 'day' ? 'Mes journées' : tab === 'fmj' ? 'Five Minute Journal' : tab === 'read' ? 'Relire' : 'Mes stats'}</h1>
        </div>
        {tab === 'read' ? (
          <button className="icon-btn bg-blush text-plum" onClick={() => setSurprise((n) => n + 1)} aria-label="Un souvenir au hasard" title="Un souvenir au hasard" data-testid="read-surprise">
            <Dices size={20} />
          </button>
        ) : (
          <button className="icon-btn md:hidden" onClick={() => navigate('settings')} aria-label="Paramètres">
            <Cog size={20} />
          </button>
        )}
      </header>
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'day', label: 'Ma journée' },
          { value: 'read', label: 'Relire' },
          { value: 'stats', label: 'Mes stats' },
        ]}
        className="w-full"
      />

      {tab === 'read' ? (
        <JournalRead logs={logs} trackers={trackers} contacts={contacts} surprise={surprise} onCloseSurprise={() => setSurprise(0)} />
      ) : tab === 'fmj' ? (
        <FmjView date={date} setDate={setDate} today={today} logs={logs} />
      ) : tab === 'day' ? (
        // Le calendrier du mois a été retiré (30/11/2026 : « le calendrier sert à rien ») ; on change de jour avec ‹ › et la bande de la semaine.
        <DayEditor date={date} setDate={setDate} today={today} log={log} logs={logs} trackers={trackers} contacts={contacts} />
      ) : (
        <Suspense fallback={<div className="min-h-[60vh]" />}>
          <AnalyticsView logs={logs} trackers={trackers} contacts={contacts} today={today} />
        </Suspense>
      )}
    </div>
  );
}

/** Five Minute Journal, à part de « Ma journée » : un jour à la fois, et la semaine en un coup d'œil. */
function FmjView({ date, setDate, today, logs }: { date: ISODate; setDate: (d: ISODate) => void; today: ISODate; logs: DayLog[] }) {
  const log = logs.find((l) => l.id === date);
  // La semaine en cours, du lundi au dimanche (comme le calendrier).
  const week = range(weekStart(today), addDays(weekStart(today), 6));
  return (
    <div className="mx-auto max-w-xl space-y-4" data-testid="fmj-view">
      <div className="card anim-rise flex items-center justify-between p-3">
        <button className="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Jour précédent">
          <ChevronLeft size={20} />
        </button>
        <div className="text-center">
          <div className="font-serif text-2xl font-semibold text-plum">{relativeDay(date, today)}</div>
          <div className="text-xs text-soft">{capitalize(fmt(date, 'EEEE d MMMM yyyy'))}</div>
        </div>
        <button className="icon-btn" onClick={() => setDate(addDays(date, 1))} disabled={date >= today} aria-label="Jour suivant">
          <ChevronRight size={20} />
        </button>
      </div>
      <FiveMinuteCard key={date} date={date} value={log?.fmj} today={today} />
      <div className="card p-3">
        <div className="label mb-2">Ma semaine</div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {week.map((d) => {
            const f = logs.find((l) => l.id === d)?.fmj;
            const m = morningDone(f);
            const e = eveningDone(f);
            return (
              <button
                key={d}
                onClick={() => setDate(d)}
                disabled={d > today}
                className={`rounded-xl py-1.5 disabled:opacity-35 ${d === date ? 'bg-blush' : ''}`}
                data-testid={`fmj-week-${d}`}
                aria-label={`${fmt(d, 'EEEE d')} : ${m ? 'matin fait' : 'matin vide'}, ${e ? 'soir fait' : 'soir vide'}`}
              >
                <div className="text-[10px] uppercase text-soft">{fmt(d, 'EEEEE')}</div>
                <div className="mt-1 flex justify-center gap-1">
                  <span className={`h-2 w-2 rounded-full ${m ? 'bg-mauve' : 'bg-line'}`} />
                  <span className={`h-2 w-2 rounded-full ${e ? 'bg-plum' : 'bg-line'}`} />
                </div>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-soft">
          <span className="mr-1 inline-block h-2 w-2 rounded-full bg-mauve" /> matin <span className="ml-2 mr-1 inline-block h-2 w-2 rounded-full bg-plum" /> soir
        </p>
      </div>
    </div>
  );
}

function itemSummary(it: DayItem, t: Tracker, names: Map<string, string>, amount?: number, withDetail = true) {
  const spec = FORMS[formOf(t)];
  const bits: string[] = [];
  if (it.media) bits.push(it.media.title);
  if (isOuting(t)) {
    bits.push(vibeOf(it, t) === 'soiree' ? 'soirée' : 'chill');
    const w = it.where;
    if (w) bits.push(WHERE_LABEL[w].toLowerCase());
  }
  if (it.alone) bits.push('seule');
  bits.push(...[...(it.people || []), ...(it.places || [])].map((id) => names.get(id) || '').filter(Boolean));
  if (spec.level && it.level) bits.push(spec.level.options[it.level - 1]?.toLowerCase() || '');
  if (spec.pain && it.pain) bits.push(`douleurs ${spec.pain.options[it.pain]?.toLowerCase() || ''}`);
  if (it.tags?.length) bits.push(...it.tags.map((x) => x.toLowerCase()));
  if (it.rating) bits.push(`${it.rating}/10`);
  if (amount) bits.push(eur(amount));
  if (it.detail && withDetail) bits.push(it.detail);
  return bits.filter(Boolean).join(', ');
}

/** Ma journée : un seul type par jour (bureau, télétravail, congé, voyage, malade, week-end). */
function DayTypeRow({
  date,
  log,
  trackers,
  onDetails,
  onCleared,
}: {
  date: ISODate;
  log?: DayLog;
  trackers: Tracker[];
  onDetails: (id: string) => void;
  onCleared: (t: Tracker) => void;
}) {
  const types = DAY_TYPES.map((id) => trackers.find((t) => t.id === id)).filter((t): t is Tracker => !!t);
  if (!types.length) return null;
  const current = dayType(log);
  const chosen = new Set((log?.items || []).filter((i) => (DAY_TYPES as readonly string[]).includes(i.trackerId)).map((i) => i.trackerId));
  const suggest = !chosen.size && isWeekend(date) ? 'tr-weekend' : undefined;
  const pick = async (t: Tracker) => {
    const on = chosen.has(t.id) && chosen.size === 1;
    const removed = types.filter((x) => chosen.has(x.id) && (on || x.id !== t.id));
    await saveLog(date, (cur) => {
      const rest = cur.items.filter((i) => !(DAY_TYPES as readonly string[]).includes(i.trackerId) || (!on && i.trackerId === t.id));
      return { items: on || rest.some((i) => i.trackerId === t.id) ? rest : [...rest, { trackerId: t.id }] };
    });
    for (const x of removed) onCleared(x);
  };
  const detailed = types.find((t) => chosen.has(t.id) && (t.id === 'tr-voyage' || t.id === 'tr-malade'));
  return (
    <section className="card overflow-hidden border-l-4" style={{ borderLeftColor: GROUP_COLOR.journee }} data-testid="day-type">
      <div className="flex items-center justify-between gap-2 px-4 py-3" style={{ background: `${GROUP_COLOR.journee}14` }}>
        <span className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: GROUP_COLOR.journee }} />
          <span className="font-serif text-lg font-semibold text-plum">Ma journée</span>
        </span>
        {current.check && <span className="text-xs text-rasp">Bureau ou télétravail ?</span>}
      </div>
      <div className="grid grid-cols-3 gap-2 px-4 pb-4 pt-3">
        {types.map((t) => {
          const on = chosen.has(t.id);
          return (
            <button
              key={t.id}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border px-2 text-sm font-medium transition active:scale-95 ${on ? 'border-transparent text-white shadow-soft' : suggest === t.id ? 'border-dashed border-mauve text-plum' : 'border-line bg-card text-ink/80'}`}
              style={on ? { background: t.color } : undefined}
              onClick={() => pick(t)}
              aria-pressed={on}
              data-testid={`daytype-${t.id}`}
            >
              <Icon name={t.icon} size={15} className="hidden shrink-0 sm:block" />
              <span className="truncate">{DAY_TYPE_LABEL[t.id as keyof typeof DAY_TYPE_LABEL] || t.name}</span>
            </button>
          );
        })}
        {detailed && (
          <button className="col-span-3 text-left text-xs text-rasp" onClick={() => onDetails(detailed.id)} data-testid="daytype-details">
            {detailed.id === 'tr-voyage' ? '+ Destination, avec qui, dépense' : '+ Symptômes'}
          </button>
        )}
      </div>
    </section>
  );
}

/** Où j'ai dormi (la nuit qui précède ce jour). */
function SleptAtCard({ date, log, contacts }: { date: ISODate; log?: DayLog; contacts: Contact[] }) {
  const where = log?.sleep?.where as SleptAt | undefined;
  const host = log?.sleep?.host;
  const people = contacts.filter((c) => c.kind === 'person' && !c.deleted);
  const set = (p: { where?: SleptAt; host?: string }) => saveLog(date, (cur) => ({ sleep: { ...(cur.sleep || {}), ...p } }));
  const color = '#5C7FA3';
  return (
    <section className="card overflow-hidden border-l-4" style={{ borderLeftColor: color }} data-testid="slept-at">
      <div className="flex items-center gap-2 px-4 py-3" style={{ background: `${color}14` }}>
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
        <span className="font-serif text-lg font-semibold text-plum">Où j'ai dormi</span>
      </div>
      <div className="space-y-3 px-4 pb-4 pt-3">
        <div className="flex flex-wrap gap-2">
          {(Object.keys(SLEPT_LABEL) as SleptAt[]).map((w) => {
            const on = where === w;
            return (
              <button
                key={w}
                className={`chip min-h-[38px] ${on ? 'chip-on' : ''}`}
                onClick={() => set(on ? { where: undefined, host: undefined } : { where: w, host: w === 'home' || w === 'away' ? undefined : host })}
                aria-pressed={on}
                data-testid={`slept-${w}`}
              >
                {SLEPT_LABEL[w]}
              </button>
            );
          })}
        </div>
        {where && where !== 'home' && where !== 'away' && people.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-soft">Chez qui ?</div>
            <div className="flex flex-wrap gap-1.5">
              {people.map((c) => {
                const on = host === c.id;
                return (
                  <button key={c.id} className={`chip ${on ? 'chip-on' : ''}`} onClick={() => set({ host: on ? undefined : c.id })} aria-pressed={on} data-testid={`slept-host-${c.id}`}>
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** Note de 1 à 10 en un geste ; retoucher la même note l'enlève. */
export function ScoreRow({ value, onChange, testid }: { value?: number; onChange: (v: number | undefined) => void; testid: string }) {
  return (
    <div className="grid grid-cols-10 gap-1" role="radiogroup">
      {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => {
        const on = value === v;
        const lit = !!value && v <= value;
        return (
          <button
            key={v}
            role="radio"
            aria-checked={on}
            aria-label={`${v} sur 10`}
            onClick={() => onChange(on ? undefined : v)}
            className={`flex h-9 items-center justify-center rounded-full font-serif text-[15px] font-semibold transition active:scale-90 ${on ? 'text-white shadow-soft' : lit ? 'text-plum' : 'text-soft'}`}
            style={{
              background: on ? 'linear-gradient(140deg, rgb(var(--c-hero2)), rgb(var(--c-hero)))' : lit ? 'rgb(var(--c-blush))' : 'rgb(var(--c-blush) / 0.4)',
            }}
            data-testid={`${testid}-${v}`}
          >
            {v}
          </button>
        );
      })}
    </div>
  );
}

// v2 : journal allégé, seules les sorties sont ouvertes au départ (une famille avec une activité notée reste visible).
const OPEN_KEY = 'lp-journal-open-groups-v2';
const DEFAULT_OPEN = ['sorties'];
const MORE_KEY = 'lp-journal-more';

function DayEditor({ date, setDate, today, log, logs, trackers, contacts }: { date: ISODate; setDate: (d: ISODate) => void; today: ISODate; log?: DayLog; logs: DayLog[]; trackers: Tracker[]; contacts: Contact[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState(log?.text || '');
  const items = log?.items || [];
  const dayExpenses = useLiveQuery(() => db.expenses.where('date').equals(date).toArray(), [date], EMPTY);
  const amounts = useMemo(() => new Map(dayExpenses.filter((e) => !e.deleted && e.journal).map((e) => [e.journal!.trackerId, e.amount])), [dayExpenses]);
  // Texte du jour : enregistré après une courte pause, et TOUJOURS avant de changer de jour ou de page.
  const pending = useRef<{ date: ISODate; text: string } | null>(null);
  const flush = () => {
    const p = pending.current;
    pending.current = null;
    if (p) saveLog(p.date, { text: p.text.trim() ? p.text : undefined });
  };
  useEffect(() => {
    flush();
    setText(log?.text || '');
    setEditing(null);
  }, [date]);
  useEffect(() => {
    if (!pending.current) setText(log?.text || '');
  }, [log?.text]);
  useEffect(() => {
    if (!pending.current) return;
    const t = setTimeout(flush, 500);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const v = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', v);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', v);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  const toggle = (t: Tracker) => {
    const has = items.find((i) => i.trackerId === t.id);
    if (!has) {
      saveLog(date, (cur) => (cur.items.some((i) => i.trackerId === t.id) ? {} : { items: [...cur.items, { trackerId: t.id }] }));
      setEditing(t.id);
    } else setEditing(t.id);
  };
  const patchItem = (id: string, p: Partial<DayItem>) =>
    saveLog(date, (cur) => ({
      items: cur.items.map((i) => (i.trackerId === id ? { ...i, ...p } : i)),
    }));
  const names = useMemo(() => new Map(contacts.map((c) => [c.id, c.name])), [contacts]);
  // Les gens et les lieux les plus fréquents des 120 derniers jours passent devant.
  const usage = useMemo(() => {
    const since = addDays(today, -120);
    const m = new Map<string, number>();
    for (const l of logs)
      if (l.date >= since && l.date <= today)
        for (const i of l.items || []) for (const id of [...(i.people || []), ...(i.places || [])]) m.set(id, (m.get(id) || 0) + 1);
    return m;
  }, [logs, today]);
  const editTracker = editing ? trackers.find((t) => t.id === editing) : undefined;
  const editItem = editing ? items.find((i) => i.trackerId === editing) : undefined;
  const removeItem = async (t: Tracker) => {
    const before = items.find((i) => i.trackerId === t.id);
    const spent = amounts.get(t.id);
    await saveLog(date, (cur) => ({
      items: cur.items.filter((i) => i.trackerId !== t.id),
    }));
    await setJournalExpense(date, t, undefined, undefined, contacts);
    setEditing(null);
    // Retirer par erreur une activité (avec son commentaire et sa dépense) se rattrape d'un geste.
    if (before)
      toast(`${t.name} retiré`, {
        label: 'Annuler',
        run: async () => {
          await saveLog(date, (cur) => (cur.items.some((i) => i.trackerId === t.id) ? {} : { items: [...cur.items, before] }));
          if (spent) await setJournalExpense(date, t, spent, before, contacts);
        },
      });
  };
  const [open, setOpen] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null');
      if (Array.isArray(v)) return v;
    } catch {
      /* stockage indisponible : valeurs par défaut */
    }
    return DEFAULT_OPEN;
  });
  const isOpen = (g: string) => open.includes(g);
  const toggleGroup = (g: string) => {
    const next = isOpen(g) ? open.filter((x) => x !== g) : [...open, g];
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      /* rien */
    }
  };
  const photo = useLiveQuery(() => db.photos.get(date), [date]);
  const hasMore = !!(
    log?.highlight ||
    log?.title ||
    log?.score ||
    log?.feelings?.some((f) => f.id !== 'hendaye') ||
    log?.sleep?.bed ||
    log?.sleep?.wake ||
    log?.sleep?.quality ||
    (photo && !photo.deleted) ||
    (log?.fmj && fmjFilled(log.fmj) > 0)
  );
  const [moreWanted, setMoreWanted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MORE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const moreOpen = moreWanted || hasMore;
  // Un détail déjà rempli garde la section ouverte, même si on l'efface en cours de route.
  useEffect(() => {
    if (hasMore) setMoreWanted(true);
  }, [hasMore]);
  const toggleMore = () => {
    const v = !moreOpen;
    setMoreWanted(v);
    try {
      localStorage.setItem(MORE_KEY, v ? '1' : '0');
    } catch {
      /* rien */
    }
  };
  const countIn = (list: Tracker[]) => list.filter((t) => items.some((i) => i.trackerId === t.id)).length;
  // Les prières se cochent sur « Aujourd'hui » : pas de doublon ici pour le jour même (on peut corriger les jours passés).
  const groups = GROUP_ORDER.filter((g) => !(g === 'priere' && date === today))
    .map((g) => ({
      g,
      list: trackers.filter((t) => (t.group || 'autres') === g && (!t.hidden || items.some((i) => i.trackerId === t.id))),
    }))
    .filter((x) => x.g !== 'journee')
    .filter((x) => x.list.length);
  const filled = items.filter((i) => trackers.some((t) => t.id === i.trackerId)).length;

  return (
    <div className="card anim-rise space-y-5 p-4" data-testid="day-editor">
      <div className="flex items-center justify-between">
        <button className="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Jour précédent">
          <ChevronLeft size={20} />
        </button>
        <div className="text-center">
          <div className="font-serif text-2xl font-semibold text-plum" data-testid="day-title">
            {relativeDay(date, today)}
          </div>
          <div className="text-xs text-soft">
            {capitalize(fmt(date, 'EEEE d MMMM yyyy'))}
            {filled > 0 && ` · ${filled} activité${filled > 1 ? 's' : ''}`}
          </div>
        </div>
        <button className="icon-btn" onClick={() => setDate(addDays(date, 1))} disabled={date >= today} aria-label="Jour suivant">
          <ChevronRight size={20} />
        </button>
      </div>
      {date < today && (
        <button className="mx-auto -mt-3 block text-xs text-rasp" onClick={() => setDate(today)}>
          Revenir à aujourd'hui
        </button>
      )}
      <WeekStrip logs={logs} selected={date} today={today} onPick={setDate} />

      {/* iPad et Mac : humeur à gauche, type de journée à droite, puis les rubriques sur deux colonnes. */}
      <div className="space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0">
      <div className="space-y-5">
      <div className="space-y-2">
        <MoodPicker date={date} value={log?.mood} />
      </div>

      <FeelingsPicker date={date} value={log?.feelings} part="hendaye" />
      </div>

      <div className="space-y-5">
      <DayTypeRow
        date={date}
        log={log}
        trackers={trackers}
        onDetails={(id) => setEditing(id)}
        onCleared={async (t) => {
          if (amounts.get(t.id)) await setJournalExpense(date, t, undefined, undefined, contacts);
          if (editing === t.id) setEditing(null);
        }}
      />
      </div>
      </div>

      <div className="space-y-5 lg:columns-2 lg:gap-5 lg:space-y-0 lg:[&>*]:mb-5 [&>*]:break-inside-avoid">
      {groups.map(({ g, list }) => (
        <section key={g} className="card overflow-hidden border-l-4" style={{ borderLeftColor: GROUP_COLOR[g] }} data-testid="journal-group">
          <button
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
            style={{ background: `${GROUP_COLOR[g]}14` }}
            onClick={() => toggleGroup(g)}
            aria-expanded={isOpen(g)}
            data-testid={`group-${g}`}
          >
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: GROUP_COLOR[g] }} />
              <span className="font-serif text-lg font-semibold text-plum">{GROUP_LABEL[g]}</span>
              {countIn(list) > 0 && (
                <span className="rounded-full px-2 py-0.5 text-xs font-medium text-white" style={{ background: GROUP_COLOR[g] }}>
                  {countIn(list)}
                </span>
              )}
            </span>
            <ChevronDown size={16} className={`text-soft transition ${isOpen(g) ? 'rotate-180' : ''}`} />
          </button>
          {(isOpen(g) || countIn(list) > 0) && (
            <div className="space-y-2 px-4 pb-4 pt-3">
              {(g === 'sorties'
                ? OUTING_FAMILIES.map((f) => ({ f, ts: list.filter((t) => familyOf(t) === f.id) })).filter((x) => x.ts.length)
                : [{ f: null as null | { id: string; label: string }, ts: list }]
              ).map(({ f, ts }) =>
                ts.some((t) => isOpen(g) || items.some((i) => i.trackerId === t.id)) ? (
                  <div key={f?.id || 'all'} className="space-y-1.5" data-testid={f ? `family-${f.id}` : undefined}>
                    {f && isOpen(g) && <div className="text-[11px] font-medium uppercase tracking-wider text-soft">{f.label}</div>}
                    <div className="flex flex-wrap gap-2">
                      {ts
                        .filter((t) => isOpen(g) || items.some((i) => i.trackerId === t.id))
                        .map((t) => {
                          const it = items.find((i) => i.trackerId === t.id);
                          const sum = it ? itemSummary(it, t, names, amounts.get(t.id), false) : '';
                          return (
                            <button
                              key={t.id}
                              className={`chip min-h-[38px] ${it ? 'border-transparent text-white shadow-soft' : ''} ${editing === t.id ? 'ring-2 ring-plum ring-offset-1' : ''}`}
                              style={it ? { background: t.color } : undefined}
                              onClick={() => toggle(t)}
                              aria-pressed={!!it}
                              data-testid={`tracker-${t.id}`}
                            >
                              <Icon name={t.icon} size={14} />
                              {t.name}
                              {sum && <span className="max-w-[13rem] truncate opacity-90">· {sum}</span>}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ) : null,
              )}
              {/* Les commentaires, en entier : on les relit sans rouvrir chaque activité. */}
              {list.some((t) => t.id !== editing && items.find((i) => i.trackerId === t.id)?.detail) && (
                <div className="space-y-1.5" data-testid="day-comments">
                  {list
                    .filter((t) => t.id !== editing && items.find((i) => i.trackerId === t.id)?.detail)
                    .map((t) => (
                      <button key={t.id} className="flex w-full gap-2.5 rounded-2xl bg-card/70 px-3 py-2 text-left shadow-soft" onClick={() => setEditing(t.id)} data-testid="day-comment">
                        <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: t.color }} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[11px] font-medium uppercase tracking-wide text-soft">{t.name}</span>
                          <span className="read-text block text-[15px] text-ink">{items.find((i) => i.trackerId === t.id)!.detail}</span>
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </section>
      ))}
      </div>

      <SleptAtCard date={date} log={log} contacts={contacts} />

      <div className="space-y-2">
        <div className="label">En quelques mots</div>
        <GrowText
          rows={3}
          placeholder="Un souvenir, une pensée, ce qui t'a fait sourire…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            pending.current = { date, text: e.target.value };
          }}
          onBlur={flush}
          aria-label="Texte du jour"
          data-testid="day-text"
        />
      </div>
      {/* Le reste, plié : on garde l'écran léger, et tout s'ouvre d'un geste (resté ouvert si on l'a ouvert). */}
      {!hasMore && (
        <div className="border-t border-line/60 pt-3">
          <button className="flex w-full items-center justify-between gap-2 text-left" onClick={toggleMore} aria-expanded={moreOpen} data-testid="day-more">
            <span className="min-w-0">
              <span className="label">Plus de détails</span>
              {!moreOpen && (
                <span className="block truncate text-xs text-soft" data-testid="day-more-summary">
                  Moment fort, photo, états, sommeil, gratitude
                </span>
              )}
            </span>
            <ChevronDown size={15} className={`shrink-0 text-soft transition ${moreOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      )}
      {moreOpen && (
        <>
          <DayMemoryFields key={`mem-${date}`} date={date} log={log} />

          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <div className="label">Ma journée sur 10</div>
              {log?.score ? (
                <div className="font-serif text-lg font-semibold text-plum" data-testid="day-score">
                  {log.score}/10
                </div>
              ) : null}
            </div>
            <ScoreRow value={log?.score} onChange={(v) => saveLog(date, { score: v })} testid="score" />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <div className="label">Mes états du jour</div>
            </div>
            <FeelingsPicker date={date} value={log?.feelings} part="zones" />
          </div>

          <SleepCard date={date} value={log?.sleep} />

          {/* Le Five Minute Journal n'a plus d'onglet à lui : il vit ici, avec le reste de la journée. */}
          <div className="space-y-2">
            <div className="label">Gratitude et intentions</div>
            <FiveMinuteCard key={`fmj-${date}`} date={date} value={log?.fmj} today={today} />
          </div>
        </>
      )}
      {/* Les détails d'une activité s'ouvrent dans une feuille, sous le pouce, au lieu de tout en bas de la liste. */}
      {editTracker && editItem && (
        <ItemPanel
          key={`${date}-${editTracker.id}`}
          date={date}
          tracker={editTracker}
          item={editItem}
          amount={amounts.get(editTracker.id)}
          contacts={contacts}
          usage={usage}
          onChange={(p) => patchItem(editTracker.id, p)}
          onRemove={() => removeItem(editTracker)}
          onDone={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** Combien de gens ou de lieux on montre d'emblée ; le reste se déplie d'un toucher. */
const TOP_CONTACTS = 8;

/**
 * Hauteur du clavier à l'écran (iPhone) : la feuille garde de la marge en bas pour que
 * le champ en cours (dépense, commentaire, prénom) reste au-dessus du clavier.
 */
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const up = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    up();
    vv.addEventListener('resize', up);
    vv.addEventListener('scroll', up);
    return () => {
      vv.removeEventListener('resize', up);
      vv.removeEventListener('scroll', up);
    };
  }, []);
  return inset;
}

/**
 * Les détails d'une activité, dans une feuille qui monte du bas : d'abord avec qui, puis où,
 * puis le reste. Seuls les champs qui ont du sens pour elle (lieu, dépense, symptômes…).
 */
function ItemPanel({
  date,
  tracker,
  item,
  amount,
  contacts,
  usage,
  onChange,
  onRemove,
  onDone,
}: {
  date: ISODate;
  tracker: Tracker;
  item: DayItem;
  amount?: number;
  contacts: Contact[];
  usage: Map<string, number>;
  onChange: (p: Partial<DayItem>) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const spec = FORMS[formOf(tracker)];
  const watch = formOf(tracker) === 'watch' || tracker.id === 'tr-cinema';
  const [adding, setAdding] = useState<Contact['kind'] | null>(null);
  const [name, setName] = useState('');
  const [showAll, setShowAll] = useState<Record<Contact['kind'], boolean>>({ person: false, place: false });
  const fmtA = (a?: number) => (a ? String(a).replace('.', ',') : '');
  const [amountText, setAmountText] = useState(fmtA(amount));
  const busy = useRef(false);
  const closing = useRef(false);
  const watchFlush = useRef<(() => Promise<boolean>) | null>(null);
  const kb = useKeyboardInset();
  useEffect(() => setAmountText(fmtA(amount)), [amount]);
  // L'ordre est figé à l'ouverture : les puces ne sautent pas sous le doigt quand on en coche une.
  const [rank] = useState(() => {
    const sorted = [...contacts].sort((a, b) => (usage.get(b.id) || 0) - (usage.get(a.id) || 0) || a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    return new Map(sorted.map((c, i) => [c.id, i]));
  });
  const ranked = (kind: Contact['kind']) =>
    contacts
      .filter((c) => c.kind === kind)
      .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  const key = (k: Contact['kind']) => (k === 'person' ? 'people' : 'places') as 'people' | 'places';
  const toggle = (c: Contact) => {
    const cur = item[key(c.kind)] || [];
    onChange({
      [key(c.kind)]: cur.includes(c.id) ? cur.filter((x) => x !== c.id) : [...cur, c.id],
      ...(c.kind === 'person' ? { alone: undefined } : {}),
    });
  };
  const submit = async () => {
    if (busy.current) return;
    if (!name.trim() || !adding) return setAdding(null);
    busy.current = true;
    try {
      const c = await addContact(name, adding, contacts);
      const cur = item[key(adding)] || [];
      if (!cur.includes(c.id))
        onChange({
          [key(adding)]: [...cur, c.id],
          ...(adding === 'person' ? { alone: undefined } : {}),
        });
      setName('');
      setAdding(null);
    } finally {
      busy.current = false;
    }
  };
  const saveAmount = async () => {
    const txt = amountText.trim();
    const v = txt ? parseAmount(txt) : undefined;
    if (txt && (v === undefined || v < 0)) {
      toast('Montant non reconnu (ex : 12,50)');
      return;
    }
    if ((v || undefined) === (amount || undefined)) return;
    await setJournalExpense(date, tracker, v, item, contacts);
    if (v) toast(`${eur(v)} ajoutés au budget (${tracker.name})`);
  };
  // Fermer la feuille (OK, toucher à côté, Échap) revient à valider.
  const done = async () => {
    if (closing.current) return;
    closing.current = true;
    // Un champ encore ouvert (dépense, prénom) s'enregistre avant de fermer.
    const el = document.activeElement as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.blur();
    try {
      const flushed = watch && !item.media && watchFlush.current ? await watchFlush.current() : false;
      if (watch && !item.media && !flushed) toast('Écris le titre pour qu’il aille dans Films & livres');
    } finally {
      onDone();
    }
  };
  // Le champ touché se place au milieu de ce qui reste visible, une fois le clavier sorti.
  const onFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA') return;
    window.setTimeout(() => t.isConnected && t.scrollIntoView({ block: 'center', behavior: 'smooth' }), 320);
  };

  const pill = (on: boolean) =>
    `inline-flex min-h-[36px] items-center gap-1 rounded-full px-3 py-1.5 text-sm transition active:scale-95 ${on ? 'bg-plum text-onaccent shadow-soft' : 'bg-card text-ink/80 ring-1 ring-inset ring-line'}`;
  const sub = 'text-[11px] font-medium uppercase tracking-wider text-soft';

  const row = (kind: Contact['kind'], label: string) => {
    const all = ranked(kind);
    const chosen = item[key(kind)] || [];
    const extra = all.length > TOP_CONTACTS;
    const open = showAll[kind] || !extra;
    const list = open ? all : all.filter((c, i) => i < TOP_CONTACTS || chosen.includes(c.id));
    return (
      <div className="space-y-2">
        <div className={sub}>{label}</div>
        <div className="flex flex-wrap gap-1.5">
          {kind === 'person' && spec.alone && (
            <button
              onClick={() =>
                onChange({
                  alone: item.alone ? undefined : true,
                  people: item.alone ? item.people : [],
                })
              }
              className={pill(!!item.alone)}
              aria-pressed={!!item.alone}
              data-testid="alone"
            >
              <User size={13} /> Seule
            </button>
          )}
          {list.map((c) => {
            const on = chosen.includes(c.id);
            return (
              <button key={c.id} onClick={() => toggle(c)} className={pill(on)} aria-pressed={on} data-testid={`contact-${c.id}`}>
                {on && <Check size={13} strokeWidth={3} />}
                {kind === 'place' && !on && <MapPin size={12} />}
                {c.name}
              </button>
            );
          })}
          {extra && (
            <button
              onClick={() => setShowAll((s) => ({ ...s, [kind]: !s[kind] }))}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium text-rasp"
              aria-expanded={open}
              data-testid={`more-${kind}`}
            >
              {open ? 'Moins' : kind === 'person' ? `Tout le monde (${all.length})` : `Tous les lieux (${all.length})`}
              <ChevronDown size={14} className={`transition ${open ? 'rotate-180' : ''}`} />
            </button>
          )}
          {adding === kind ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
              className="flex items-center gap-1"
            >
              <input
                autoFocus
                className="input w-40 py-1.5"
                placeholder={kind === 'person' ? 'Prénom' : 'Nom du lieu'}
                enterKeyHint="done"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={submit}
                data-testid={`new-${kind}`}
              />
            </form>
          ) : (
            <button
              onClick={() => setAdding(kind)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-dashed border-mauve px-3 py-1.5 text-sm text-plum"
              data-testid={`add-${kind}`}
            >
              <Plus size={13} /> {kind === 'person' ? 'Quelqu’un' : 'Un lieu'}
            </button>
          )}
        </div>
      </div>
    );
  };
  const choice = (field: 'level' | 'pain', conf: { label: string; options: string[] }, offset: number) => (
    <div className="space-y-2">
      <div className={sub}>{conf.label}</div>
      <div className="flex flex-wrap gap-1.5">
        {conf.options.map((o, i) => {
          const v = i + offset;
          const on = item[field] === v;
          return (
            <button key={o} onClick={() => onChange({ [field]: on ? undefined : v })} className={pill(on)} aria-pressed={on} data-testid={`${field}-${v}`}>
              {o}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <Sheet
      open
      onClose={done}
      title={
        <span className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-soft" style={{ background: tracker.color }}>
            <Icon name={tracker.icon} size={17} />
          </span>
          <span className="min-w-0">
            <span className="block truncate leading-tight">{tracker.name}</span>
            <span className="block font-sans text-xs font-normal tracking-normal text-soft">{capitalize(fmt(date, 'EEEE d MMMM'))}</span>
          </span>
        </span>
      }
      footer={
        <div className="flex items-center gap-2">
          <button className="btn-soft px-4 py-2.5 text-sm" onClick={onRemove} data-testid="item-remove">
            <Trash2 size={15} /> Retirer
          </button>
          <button className="btn-primary ml-auto min-w-[7rem] px-6 py-2.5 text-sm" onClick={done} data-testid="with-done">
            OK
          </button>
        </div>
      }
    >
      <div className="space-y-5 pt-1" onFocus={onFocus} style={kb ? { paddingBottom: kb } : undefined} data-testid="item-panel">
        {watch && <WatchPicker date={date} item={item} filmOnly={tracker.id === 'tr-cinema'} onChange={onChange} flushRef={watchFlush} />}
        {spec.people && row('person', 'Avec qui ?')}
        {spec.places && row('place', spec.placesLabel || 'Quel endroit ?')}
        {isOuting(tracker) && (
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <div className={sub}>Ambiance</div>
              <div className="flex gap-1.5">
                {(['chill', 'soiree'] as const).map((v) => {
                  const on = vibeOf(item, tracker) === v;
                  return (
                    <button key={v} onClick={() => onChange({ vibe: v })} className={pill(on)} aria-pressed={on} data-testid={`vibe-${v}`}>
                      {v === 'chill' ? 'Chill' : 'Soirée'}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <div className={sub}>Où</div>
              <div className="flex flex-wrap gap-1.5">
                {(['out', 'host', 'home'] as Where[]).map((w) => {
                  const on = whereOf(item, tracker) === w;
                  return (
                    <button key={w} onClick={() => onChange({ where: w })} className={pill(on)} aria-pressed={on} data-testid={`where-${w}`}>
                      {WHERE_LABEL[w]}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        {spec.rate && (
          <div className="space-y-2">
            <div className={sub}>{spec.rate}</div>
            <ScoreRow value={item.rating} onChange={(v) => onChange({ rating: v })} testid="rating" />
          </div>
        )}
        {spec.level && choice('level', spec.level, 1)}
        {spec.pain && choice('pain', spec.pain, 0)}
        {spec.tags && (
          <div className="space-y-2">
            <div className={sub}>{spec.tags.label}</div>
            <div className="flex flex-wrap gap-1.5">
              {spec.tags.options.map((o) => {
                const on = (item.tags || []).includes(o);
                return (
                  <button
                    key={o}
                    onClick={() =>
                      onChange({
                        tags: on ? (item.tags || []).filter((x) => x !== o) : [...(item.tags || []), o],
                      })
                    }
                    className={pill(on)}
                    aria-pressed={on}
                    data-testid={`tag-${o}`}
                  >
                    {on && <Check size={12} strokeWidth={3} />}
                    {o}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {spec.amount && (
          <div className="space-y-2">
            <div className={sub}>Dépense (ajoutée au budget)</div>
            <div className="flex items-center gap-2">
              <input
                className="input w-32"
                inputMode="decimal"
                enterKeyHint="done"
                placeholder="0,00 €"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                onBlur={saveAmount}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                aria-label="Dépense"
                data-testid="item-amount"
              />
              <span className="text-xs text-soft">{amount ? 'visible dans Budget → Variables' : 'facultatif'}</span>
            </div>
          </div>
        )}
        <div className="space-y-2">
          <div className={sub}>Commentaire</div>
          <SavedText
            rows={2}
            placeholder={spec.comment}
            value={item.detail || ''}
            onSave={(v) => v.trim() !== (item.detail || '') && onChange({ detail: v.trim() || undefined })}
            aria-label="Commentaire"
            data-testid="item-comment"
          />
        </div>
      </div>
    </Sheet>
  );
}

/**
 * Bande des 7 derniers jours (remplace le calendrier du mois, jugé inutile) : un geste pour changer de jour,
 * la couleur de l'humeur en pastille, sans grille à déchiffrer.
 */
function WeekStrip({ logs, selected, today, onPick }: { logs: DayLog[]; selected: ISODate; today: ISODate; onPick: (d: ISODate) => void }) {
  const end = selected >= addDays(today, -3) ? today : addDays(selected, 3);
  const days = range(addDays(end, -6), end);
  const byDate = useMemo(() => new Map(logs.map((l) => [l.date, l])), [logs]);
  return (
    <div className="grid grid-cols-7 gap-1.5" data-testid="week-strip">
      {days.map((d) => {
        const l = byDate.get(d);
        const m = l?.mood ? MOODS[l.mood - 1] : undefined;
        const on = d === selected;
        return (
          <button
            key={d}
            onClick={() => onPick(d)}
            className={`flex flex-col items-center gap-1 rounded-2xl py-2 transition active:scale-95 ${on ? 'bg-rasp text-onaccent shadow-soft' : 'bg-sunk/70 text-ink hover:bg-blush'}`}
            aria-label={`${fmt(d, 'EEEE d MMMM')}${m ? ' · ' + m.label : ''}`}
            aria-pressed={on}
            data-testid={`strip-${d}`}
          >
            <span className={`text-[11px] font-semibold uppercase tracking-wider ${on ? '' : 'text-soft'}`}>{fmt(d, 'EEEEE')}</span>
            <span className="font-serif text-xl leading-none">{Number(d.slice(8))}</span>
            <span className="h-2 w-2 rounded-full" style={{ background: m ? m.color : 'transparent', boxShadow: m && on ? '0 0 0 2px rgb(var(--c-onaccent))' : undefined }} />
          </button>
        );
      })}
    </div>
  );
}
