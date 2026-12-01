import { CalendarClock, ChevronLeft, ChevronRight, FolderHeart, Inbox, List, Plane, Plus, Target } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { DayTimeline, PaymentsList, Planning, TaskList, quickMove, type DayCtx } from '../components/DayViews';
import { TaskItem } from '../components/TaskItem';
import { ReviewCard, WeeklyReview } from '../components/WeeklyReview';
import { useDayLogs, useTrackers } from './Journal';
import { Empty, Progress, Section, Segmented } from '../components/ui';
import type { DayLog, ISODate, Task } from '../db/types';
import { WEEKDAYS_SHORT, addDays, capitalize, fmt, monthOf, range, weekStart } from '../lib/dates';
import { eur, financeOccurrencesIn, togglePayment, type Occurrence } from '../lib/finance';
import { useAllTasks, useCategoryMap, useFinance, useMedia, useProjects, useToday } from '../lib/hooks';
import { expandTasks, isMultiDay, isOpen, spansDay, type TaskView } from '../lib/tasks';
import { navigate, openEditor, useRoute } from '../lib/ui-store';

type Mode = 'day' | 'week' | 'upcoming' | 'inbox';
const modeOf = (param?: string): Mode => (param === 'inbox' || param === 'upcoming' || param === 'day' ? param : 'week');

function projectProgress(p: { milestones: { done: boolean }[] }, tasks: Task[]) {
  const total = p.milestones.length + tasks.length;
  const done = p.milestones.filter((m) => m.done).length + tasks.filter((t) => t.status === 'done').length;
  return total ? Math.round((done / total) * 100) : 0;
}

export function CalendarPage() {
  const today = useToday();
  const { param } = useRoute();
  // La vue suit l'adresse (#/calendar/day…) : toucher l'onglet Agenda (#/calendar) ramène toujours à la semaine.
  const mode = modeOf(param);
  const [sel, setSel] = useState<ISODate>(today);
  const all = useAllTasks();
  const cats = useCategoryMap();
  const projectsArr = useProjects();
  const finance = useFinance();
  const projects = useMemo(() => new Map(projectsArr.map((p) => [p.id, p])), [projectsArr]);
  const ctx: DayCtx = { today, cats, projects };
  const wide = useMedia('(min-width: 1024px)');
  const tablet = useMedia('(min-width: 768px)');
  const [reviewing, setReviewing] = useState(false);
  const logs = useDayLogs();
  const trackers = useTrackers();
  const setMode = (m: Mode) => navigate('calendar', m === 'week' ? undefined : m);

  const ws = weekStart(sel);
  const weekTasks = useMemo(() => expandTasks(all, ws, addDays(ws, 6)), [all, ws]);
  const loads = useMemo(() => range(ws, addDays(ws, 6)).map((d) => loadOf(weekTasks.filter((t) => spansDay(t, d)))), [weekTasks, ws]);

  const step = (n: number) => setSel(addDays(sel, mode === 'day' ? n : 7 * n));
  const onToday = mode === 'day' ? sel === today : ws === weekStart(today);
  const pickInWeek = (d: ISODate) => {
    setSel(d);
    document.getElementById(`wd-${d}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const title = mode === 'day' ? capitalize(fmt(sel, 'EEEE d MMMM')) : mode === 'week' ? `Semaine du ${fmt(ws, 'd MMM')}` : mode === 'upcoming' ? 'À venir' : 'Plus tard';
  const dated = mode === 'day' || mode === 'week';

  return (
    <div className="space-y-4 md:space-y-5">
      <header className="anim-rise space-y-3">
        <div className="flex items-center gap-1">
          <h1 className="h-title min-w-0 flex-1 truncate text-3xl leading-tight md:text-4xl">{title}</h1>
          {dated && (
            <div className="-mr-2 flex shrink-0 items-center">
              {!onToday && (
                <button className="btn-ghost mr-0.5 px-2.5 py-1.5 text-xs" onClick={() => setSel(today)}>
                  Aujourd'hui
                </button>
              )}
              <button className="icon-btn" onClick={() => step(-1)} aria-label="Précédent">
                <ChevronLeft size={20} />
              </button>
              <button className="icon-btn" onClick={() => step(1)} aria-label="Suivant">
                <ChevronRight size={20} />
              </button>
            </div>
          )}
        </div>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'day', label: 'Jour' },
            { value: 'week', label: 'Semaine' },
            { value: 'upcoming', label: 'À venir' },
            {
              value: 'inbox',
              label: (
                <span className="inline-flex items-center justify-center gap-1" aria-label="Plus tard">
                  <Inbox size={15} className="hidden shrink-0 sm:block" />
                  <span>Plus tard</span>
                </span>
              ),
            },
          ]}
        />
        {dated && <WeekStrip start={ws} sel={sel} today={today} loads={loads.map((l) => l.level)} onPick={mode === 'day' ? setSel : pickInWeek} />}
      </header>

      {mode === 'day' && <DayView date={sel} all={all} ctx={ctx} finance={finance} />}
      {mode === 'week' && (
        <WeekView
          start={ws}
          tasks={weekTasks}
          ctx={ctx}
          finance={finance}
          wide={wide}
          grid={tablet}
          onPick={(d) => {
            setSel(d);
            setMode('day');
          }}
        />
      )}
      {mode === 'upcoming' && <ReviewCard onOpen={() => setReviewing(true)} />}
      {mode === 'upcoming' && <UpcomingView all={all} ctx={ctx} projectsArr={projectsArr} />}
      {reviewing && <WeeklyReview today={today} logs={logs as DayLog[]} all={all} trackers={trackers} onClose={() => setReviewing(false)} />}
      {mode === 'inbox' && <InboxView all={all} ctx={ctx} />}
    </div>
  );
}

const LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

/** Les 7 jours de la semaine en un ruban : un point dit si la journée est chargée, un toucher l'ouvre. */
function WeekStrip({ start, sel, today, loads, onPick }: { start: ISODate; sel: ISODate; today: ISODate; loads: number[]; onPick: (d: ISODate) => void }) {
  return (
    <div className="grid grid-cols-7 gap-1 md:max-w-xl" role="group" aria-label="Jours de la semaine" data-testid="week-strip">
      {range(start, addDays(start, 6)).map((d, i) => {
        const on = d === sel;
        const isToday = d === today;
        return (
          <button
            key={d}
            onClick={() => onPick(d)}
            aria-pressed={on}
            aria-label={capitalize(fmt(d, 'EEEE d MMMM'))}
            className={`flex flex-col items-center gap-0.5 rounded-2xl py-1.5 transition active:scale-95 ${
              on ? 'bg-rasp text-onaccent shadow-soft' : isToday ? 'text-rasp ring-1 ring-inset ring-rasp/50' : 'text-plum hover:bg-blush/60'
            }`}
            data-testid="strip-day"
          >
            <span className={`text-[11px] font-medium uppercase ${on ? 'opacity-85' : isToday ? '' : 'text-soft'}`}>{LETTERS[i]}</span>
            <span className="text-[17px] font-semibold leading-none tabular-nums">{fmt(d, 'd')}</span>
            <span className="flex h-1.5 items-center gap-0.5" aria-hidden>
              {Array.from({ length: Math.min(loads[i], 3) }, (_, k) => (
                <span key={k} className={`h-1 w-1 rounded-full ${on ? 'bg-onaccent' : 'bg-rasp/70'}`} />
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const DAY_VIEW_KEY = 'agenda-day-view';
function readDayView(): 'list' | 'grid' {
  try {
    return localStorage.getItem(DAY_VIEW_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

function DayView({ date, all, ctx, finance }: { date: ISODate; all: Task[]; ctx: DayCtx; finance: ReturnType<typeof useFinance> }) {
  const [view, setViewState] = useState<'list' | 'grid'>(readDayView);
  const setView = (v: 'list' | 'grid') => {
    setViewState(v);
    try {
      localStorage.setItem(DAY_VIEW_KEY, v);
    } catch {
      /* stockage indisponible : le choix vaut pour cette visite */
    }
  };
  const day = useMemo(() => expandTasks(all, date, date), [all, date]);
  const due = all.filter((t) => isOpen(t) && t.dueDate === date);
  const pay = financeOccurrencesIn(finance, date, date);
  const nEvents = day.filter((t) => t.kind === 'event').length;
  const nTasks = day.length - nEvents;
  const summary = [nEvents && `${nEvents} rendez-vous`, nTasks && `${nTasks} tâche${nTasks > 1 ? 's' : ''}`].filter(Boolean).join(' · ') || 'Journée libre';
  return (
    <div className="space-y-5">
      {due.length > 0 && (
        <div className="space-y-2" data-testid="day-due">
          <div className="label text-rasp">Échéances ce jour</div>
          <TaskList tasks={due} ctx={{ ...ctx, day: date }} />
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-xs font-medium text-soft">{summary}</span>
        <Segmented
          value={view}
          onChange={setView}
          className="shrink-0 [&>button]:flex-none [&>button]:px-2.5 [&>button]:py-1 [&>button]:text-xs"
          options={[
            {
              value: 'list',
              label: (
                <span className="inline-flex items-center gap-1" aria-label="Liste">
                  <List size={13} /> Liste
                </span>
              ),
            },
            {
              value: 'grid',
              label: (
                <span className="inline-flex items-center gap-1" aria-label="Grille horaire">
                  <CalendarClock size={13} /> Grille horaire
                </span>
              ),
            },
          ]}
        />
      </div>
      {view === 'list' ? <DayTimeline tasks={day} ctx={ctx} date={date} empty="Rien de prévu ce jour-là." /> : <Planning tasks={day} ctx={ctx} date={date} />}
      {pay.length > 0 && (
        <div className="space-y-2" data-testid="day-payments">
          <div className="label">Prélèvements et revenus</div>
          <PaymentsList items={pay} onToggle={togglePayment} compact />
        </div>
      )}
      <button className="btn-soft" onClick={() => openEditor({ type: 'task', defaults: { date } })}>
        <Plus size={16} /> Ajouter ce jour-là
      </button>
    </div>
  );
}

function loadOf(items: TaskView[]) {
  const minutes = items.reduce((a, t) => a + (t.duration || (t.kind === 'event' ? 60 : 30)), 0);
  const level = items.length >= 7 || minutes >= 420 ? 3 : items.length >= 4 || minutes >= 240 ? 2 : items.length ? 1 : 0;
  return { minutes, level };
}
const LOAD_LABEL = ['Libre', 'Légère', 'Remplie', 'Chargée'];
const LOAD_COLOR = ['transparent', 'rgb(var(--c-mauve))', 'rgb(var(--c-sakura))', 'rgb(var(--c-rasp))'];

type WeekProps = { start: ISODate; tasks: TaskView[]; ctx: DayCtx; finance: ReturnType<typeof useFinance>; wide: boolean; grid: boolean; onPick: (d: ISODate) => void };

function WeekView(props: WeekProps) {
  return props.grid ? <WeekGrid {...props} /> : <WeekList {...props} />;
}

/** Reporter d'un jour sans ouvrir la fiche (le glisser-déposer n'existe pas sur iPhone). */
function MoveButtons({ t, d, className = '' }: { t: TaskView; d: ISODate; className?: string }) {
  return (
    <div className={`absolute right-1 top-1/2 flex -translate-y-1/2 gap-0.5 ${className}`}>
      <button className="flex h-7 w-7 items-center justify-center rounded-full bg-blush text-plum" onClick={() => quickMove(t, addDays(d, -1), 'Déplacée la veille')} aria-label="Déplacer au jour précédent">
        <ChevronLeft size={14} />
      </button>
      <button className="flex h-7 w-7 items-center justify-center rounded-full bg-blush text-plum" onClick={() => quickMove(t, addDays(d, 1), 'Déplacée au lendemain')} aria-label="Déplacer au jour suivant">
        <ChevronRight size={14} />
      </button>
    </div>
  );
}

function PayLine({ p }: { p: Occurrence }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-blush/60 px-2.5 py-1.5 text-sm text-plum">
      <span className="font-semibold tabular-nums">
        {p.refType === 'income' ? '+' : '−'}
        {eur(p.planned)}
      </span>
      <span className="min-w-0 flex-1 truncate">{p.label}</span>
      {p.confirmed === undefined && p.refType === 'fixed' && <span className="shrink-0 text-xs text-soft">à confirmer</span>}
    </div>
  );
}

/** iPhone : la semaine d'un seul fil, jour par jour ; les jours libres tiennent sur une ligne. */
function WeekList({ start, tasks, ctx, finance, onPick }: WeekProps) {
  const days = range(start, addDays(start, 6));
  const pay = financeOccurrencesIn(finance, start, addDays(start, 6));
  const rows = days.map((d, i) => ({ d, i, items: tasks.filter((t) => spansDay(t, d)), dpay: pay.filter((p) => p.date === d) }));
  // Jours libres consécutifs regroupés : « Mer 25 · Jeu 26 — libre ».
  const blocks: (typeof rows)[] = [];
  for (const r of rows) {
    const empty = !r.items.length && !r.dpay.length;
    const last = blocks[blocks.length - 1];
    const lastEmpty = last && !last[0].items.length && !last[0].dpay.length;
    if (empty && lastEmpty) last.push(r);
    else blocks.push([r]);
  }
  const dayName = (d: ISODate, i: number) => `${WEEKDAYS_SHORT[i]} ${fmt(d, 'd')}`;
  return (
    <div className="divide-y divide-line/70" data-testid="week-list">
      {blocks.map((block) => {
        const { d, i, items, dpay } = block[0];
        if (!items.length && !dpay.length)
          return (
            <div key={d} className="flex items-center gap-1 py-2 text-sm text-soft" data-testid="week-free">
              {block.map((r, k) => (
                <Fragment key={r.d}>
                  {k > 0 && <span aria-hidden>·</span>}
                  <span id={`wd-${r.d}`} data-testid="week-day" className="scroll-mt-24">
                    <button
                      className={`rounded-lg px-1 py-0.5 font-medium hover:bg-blush/60 ${r.d === ctx.today ? 'text-rasp' : 'text-plum/80'}`}
                      onClick={() => onPick(r.d)}
                    >
                      {dayName(r.d, r.i)}
                    </button>
                  </span>
                </Fragment>
              ))}
              <span className="ml-1">— libre</span>
              <button
                className="ml-auto flex h-7 w-7 items-center justify-center rounded-full text-soft hover:bg-blush/60"
                onClick={() => openEditor({ type: 'task', defaults: { date: block[0].d } })}
                aria-label={`Ajouter le ${fmt(block[0].d, 'EEEE d')}`}
              >
                <Plus size={15} />
              </button>
            </div>
          );
        const load = loadOf(items);
        const isToday = d === ctx.today;
        return (
          <section key={d} id={`wd-${d}`} className="scroll-mt-24 space-y-1.5 pb-3 pt-2.5" data-testid="week-day">
            <div className="flex items-center gap-2">
              <button className="flex min-w-0 items-baseline gap-1.5 text-left" onClick={() => onPick(d)}>
                <span className={`text-sm font-semibold uppercase tracking-wider ${isToday ? 'text-rasp' : 'text-soft'}`}>{WEEKDAYS_SHORT[i]}</span>
                <span className={`font-serif text-xl leading-none ${isToday ? 'text-rasp' : 'text-plum'}`}>{fmt(d, 'd')}</span>
                {isToday && <span className="text-xs font-medium text-rasp">aujourd'hui</span>}
              </button>
              {load.level > 0 && (
                <span className="flex items-center gap-1 text-xs text-soft" title={`${Math.round(load.minutes / 60)} h estimées`}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: LOAD_COLOR[load.level] }} />
                  {LOAD_LABEL[load.level]}
                </span>
              )}
              <button
                className="ml-auto flex h-7 w-7 items-center justify-center rounded-full bg-blush text-plum"
                onClick={() => openEditor({ type: 'task', defaults: { date: d } })}
                aria-label={`Ajouter le ${fmt(d, 'EEEE d')}`}
              >
                <Plus size={15} />
              </button>
            </div>
            {items.map((t) => {
              const movable = t.kind === 'task' && isOpen(t);
              return (
                <div key={t.id} className="relative">
                  <div className={movable ? 'pr-16' : ''}>
                    <TaskItem t={t} today={ctx.today} day={d} cat={t.categoryId ? ctx.cats.get(t.categoryId) : undefined} compact />
                  </div>
                  {movable && <MoveButtons t={t} d={d} />}
                </div>
              );
            })}
            {dpay.map((p) => (
              <PayLine key={p.refId} p={p} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** iPad et Mac : 2 puis 3 colonnes (7 colonnes rendaient les titres illisibles), avec glisser-déposer d'un jour à l'autre. */
function WeekGrid({ start, tasks, ctx, finance, wide, onPick }: WeekProps) {
  const days = range(start, addDays(start, 6));
  const pay = financeOccurrencesIn(finance, start, addDays(start, 6));
  const [dragOver, setDragOver] = useState<string | null>(null);

  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
      {days.map((d, i) => {
        const items = tasks.filter((t) => spansDay(t, d));
        const dpay = pay.filter((p) => p.date === d);
        const load = loadOf(items);
        const isToday = d === ctx.today;
        return (
          <div
            key={d}
            id={`wd-${d}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(d);
            }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => {
              setDragOver(null);
              const raw = e.dataTransfer.getData('text/task');
              if (raw) {
                const t = JSON.parse(raw) as TaskView;
                if (t.date !== d) quickMove(t, d, `Déplacée au ${fmt(d, 'EEEE d')}`);
              }
            }}
            className={`card flex scroll-mt-24 flex-col gap-2 p-2.5 transition ${isToday ? 'ring-2 ring-rasp/40' : ''} ${dragOver === d ? 'bg-blush/60' : ''} ${wide ? 'min-h-[180px]' : ''}`}
            data-testid="week-day"
          >
            <button className="flex items-center justify-between text-left" onClick={() => onPick(d)}>
              <span>
                <span className={`text-sm font-semibold uppercase tracking-wider ${isToday ? 'text-rasp' : 'text-soft'}`}>{WEEKDAYS_SHORT[i]}</span>
                <span className={`ml-1.5 font-serif text-2xl ${isToday ? 'text-rasp' : 'text-plum'}`}>{fmt(d, 'd')}</span>
              </span>
              {load.level > 0 && (
                <span className="flex items-center gap-1 text-xs text-soft" title={`${Math.round(load.minutes / 60)} h estimées`}>
                  <span className="h-2 w-2 rounded-full" style={{ background: LOAD_COLOR[load.level] }} />
                  <span>{LOAD_LABEL[load.level]}</span>
                </span>
              )}
            </button>
            {load.level > 0 && <div className="h-1 rounded-full" style={{ background: LOAD_COLOR[load.level], opacity: 0.6 }} />}
            {items.map((t) => (
              <div key={t.id} className="group relative">
                <div className={t.kind === 'task' && isOpen(t) && !wide ? 'pr-16' : ''}>
                  <TaskItem t={t} today={ctx.today} day={d} cat={t.categoryId ? ctx.cats.get(t.categoryId) : undefined} compact />
                </div>
                {t.kind === 'task' && isOpen(t) && <MoveButtons t={t} d={d} className={wide ? 'opacity-0 group-hover:opacity-100' : ''} />}
              </div>
            ))}
            {dpay.map((p) => (
              <PayLine key={p.refId} p={p} />
            ))}
            <button className="mt-auto rounded-lg py-1.5 text-sm font-medium text-soft hover:bg-blush/50" onClick={() => openEditor({ type: 'task', defaults: { date: d } })}>
              + Ajouter
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * « À venir » remplace la grille du mois (29/11/2026 : « la vision du mois ne sert à rien ») :
 * les voyages d'abord, puis les rendez-vous des semaines qui viennent, les objectifs du mois et les projets.
 */
function UpcomingView({ all, ctx, projectsArr }: { all: Task[]; ctx: DayCtx; projectsArr: ReturnType<typeof useProjects> }) {
  const today = ctx.today;
  const horizon = addDays(today, 183);
  const tasks = useMemo(() => expandTasks(all, today, horizon), [all, today, horizon]);
  const stays = tasks
    .filter((t) => isMultiDay(t) && t.endDate! >= today && t.outcome !== 'cancelled')
    .filter((t, i, arr) => arr.findIndex((x) => x.id === t.id) === i)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const in30 = addDays(today, 30);
  const events = tasks
    .filter((t) => t.kind === 'event' && !isMultiDay(t) && t.date && t.date > today && t.date <= in30 && !t.outcome)
    .sort((a, b) => (a.date! + (a.time || '')).localeCompare(b.date! + (b.time || '')));
  const byDay = new Map<string, TaskView[]>();
  for (const e of events) byDay.set(e.date!, [...(byDay.get(e.date!) || []), e]);

  const month = monthOf(today);
  const goals = all.filter((t) => !t.deleted && !t.date && !t.recurrence && !!t.targetMonth && t.targetMonth <= month && isOpen(t));
  const active = projectsArr.filter((p) => p.status === 'active' || p.status === 'planned');

  return (
    <div className="space-y-7">
      <Section
        title={
          <span className="inline-flex items-center gap-2">
            <Plane size={18} className="text-rasp" /> Voyages et séjours
          </span>
        }
        action={
          <button className="btn-primary py-1.5 text-xs" onClick={() => openEditor({ type: 'stay' })} data-testid="add-stay">
            <Plus size={14} /> Voyage
          </button>
        }
      >
        {stays.length ? (
          <div className="space-y-2" data-testid="upcoming-stays">
            {stays.map((t) => {
              const n = Math.round((Date.parse(t.endDate!) - Date.parse(t.date!)) / 864e5) + 1;
              const now = t.date! <= today;
              const away = t.categoryId === 'cat-voyages';
              return (
                <button
                  key={t.id}
                  className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left ${now ? 'card-hero' : 'card'}`}
                  onClick={() => openEditor({ type: 'task', task: t })}
                  data-testid="upcoming-stay"
                >
                  <span className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl ${now ? 'bg-onhero/15' : 'bg-blush text-plum'}`}>
                    <span className="text-[17px] font-semibold leading-none">{fmt(t.date!, 'd')}</span>
                    <span className="text-[10px] uppercase">{fmt(t.date!, 'MMM')}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-serif text-lg font-semibold leading-tight">{t.title}</span>
                    <span className={`block text-xs ${now ? 'opacity-80' : 'text-soft'}`}>
                      {now ? 'en ce moment · ' : ''}
                      {away ? '' : 'chez moi · '}du {fmt(t.date!, 'EEE d')} au {fmt(t.endDate!, 'EEE d MMM')} · {n} jours
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-soft">Aucun voyage prévu. Touche « Voyage », ou écris « Lisbonne du 4 au 6 décembre » dans le +.</p>
        )}
      </Section>

      <Section title="Prochains rendez-vous">
        {!events.length && <p className="text-sm text-soft">Rien dans les 30 prochains jours.</p>}
        <div className="space-y-4" data-testid="upcoming-events">
          {[...byDay.entries()].map(([d, list]) => (
            <div key={d} className="space-y-2">
              <div className="label">{d === addDays(today, 1) ? 'Demain' : capitalize(fmt(d, 'EEEE d MMMM'))}</div>
              <TaskList tasks={list} ctx={{ ...ctx, day: d }} />
            </div>
          ))}
        </div>
      </Section>

      <Section
        title={
          <span className="inline-flex items-center gap-2">
            <Target size={18} className="text-rasp" /> Mes objectifs du mois
          </span>
        }
        action={
          <button className="btn-soft py-1.5 text-xs" onClick={() => openEditor({ type: 'task', defaults: { targetMonth: month, date: undefined } })} data-testid="add-goal">
            + Objectif
          </button>
        }
      >
        <TaskList tasks={goals} ctx={ctx} empty="Ce que tu veux accomplir ce mois-ci, sans choisir de jour." />
      </Section>

      <Section
        title={
          <span className="inline-flex items-center gap-2">
            <FolderHeart size={18} className="text-rasp" /> Mes projets
          </span>
        }
        action={
          <button className="btn-soft py-1.5 text-xs" onClick={() => navigate('projects')} data-testid="open-projects">
            Tout voir
          </button>
        }
      >
        {active.length ? (
          <div className="space-y-2">
            {active.slice(0, 4).map((p) => {
              const pt = all.filter((t) => !t.deleted && t.projectId === p.id && !t.recurrence);
              return (
                <button key={p.id} onClick={() => navigate('projects', p.id)} className="card w-full space-y-2 p-3 text-left">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <span className="flex-1 truncate">{p.title}</span>
                  </div>
                  <Progress value={projectProgress(p, pt)} />
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-soft">Aucun projet en cours.</p>
        )}
      </Section>
    </div>
  );
}

const PRIO = { must: 0, should: 1, could: 2 };

function InboxView({ all, ctx }: { all: Task[]; ctx: DayCtx }) {
  const items = all
    .filter((t) => isOpen(t) && !t.date && !t.targetMonth && !t.recurrence)
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || PRIO[a.priority] - PRIO[b.priority] || b.createdAt - a.createdAt);
  return (
    <div className="space-y-3">
      <p className="text-sm text-soft">Ce qui n'a pas de date, et ce qui « peut attendre » et n'a pas été fait. Rien ne s'y accumule dans ta journée : tu choisis quand.</p>
      {!items.length && <Empty icon={<Inbox size={20} />}>Rien en attente.</Empty>}
      {items.map((t) => (
        <div key={t.id} className="space-y-1.5">
          <TaskItem t={t} today={ctx.today} cat={t.categoryId ? ctx.cats.get(t.categoryId) : undefined} />
          <div className="flex gap-2 pl-3">
            <button className="chip text-xs" onClick={() => quickMove(t, ctx.today, "Planifiée aujourd'hui")}>
              Aujourd'hui
            </button>
            <button className="chip text-xs" onClick={() => quickMove(t, addDays(ctx.today, 1), 'Planifiée demain')}>
              Demain
            </button>
            <button className="chip text-xs" onClick={() => quickMove(t, addDays(weekStart(ctx.today), 7), 'Planifiée lundi prochain')}>
              Semaine prochaine
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
