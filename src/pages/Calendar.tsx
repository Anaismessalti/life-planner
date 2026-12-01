import { ChevronLeft, ChevronRight, FolderHeart, Inbox, Plane, Plus, Target } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DayAgenda, PaymentsList, Planning, PriorityBoard, TaskList, quickMove, type DayCtx } from '../components/DayViews';
import { TaskItem } from '../components/TaskItem';
import { ReviewCard, WeeklyReview } from '../components/WeeklyReview';
import { useDayLogs, useTrackers } from './Journal';
import { Empty, Progress, Section, Segmented } from '../components/ui';
import type { DayLog, ISODate, Task } from '../db/types';
import { WEEKDAYS_SHORT, addDays, capitalize, fmt, monthOf, range, weekStart } from '../lib/dates';
import { eur, financeOccurrencesIn, togglePayment } from '../lib/finance';
import { useAllTasks, useCategoryMap, useFinance, useMedia, useProjects, useToday } from '../lib/hooks';
import { expandTasks, isMultiDay, isOpen, spansDay, type TaskView } from '../lib/tasks';
import { navigate, openEditor, useRoute } from '../lib/ui-store';

type Mode = 'day' | 'week' | 'upcoming' | 'inbox';

function projectProgress(p: { milestones: { done: boolean }[] }, tasks: Task[]) {
  const total = p.milestones.length + tasks.length;
  const done = p.milestones.filter((m) => m.done).length + tasks.filter((t) => t.status === 'done').length;
  return total ? Math.round((done / total) * 100) : 0;
}

export function CalendarPage() {
  const today = useToday();
  const { param } = useRoute();
  const [mode, setModeState] = useState<Mode>(param === 'inbox' ? 'inbox' : param === 'upcoming' ? 'upcoming' : param === 'day' ? 'day' : 'week');
  const [sel, setSel] = useState<ISODate>(today);
  // Arriver sur « Agenda › À venir » depuis un autre écran sélectionne la bonne vue.
  useEffect(() => {
    if (param === 'upcoming' || param === 'inbox' || param === 'day') setModeState(param);
  }, [param]);
  const all = useAllTasks();
  const cats = useCategoryMap();
  const projectsArr = useProjects();
  const finance = useFinance();
  const projects = useMemo(() => new Map(projectsArr.map((p) => [p.id, p])), [projectsArr]);
  const ctx: DayCtx = { today, cats, projects };
  const wide = useMedia('(min-width: 1024px)');
  const [reviewing, setReviewing] = useState(false);
  const logs = useDayLogs();
  const trackers = useTrackers();
  const setMode = (m: Mode) => {
    setModeState(m);
    if (m !== 'inbox' && param === 'inbox') navigate('calendar');
  };

  const step = (n: number) => {
    if (mode === 'day') setSel(addDays(sel, n));
    if (mode === 'week') setSel(addDays(sel, 7 * n));
  };

  const title = mode === 'day' ? capitalize(fmt(sel, 'EEEE d MMMM')) : mode === 'week' ? `Semaine du ${fmt(weekStart(sel), 'd MMM')}` : mode === 'upcoming' ? 'À venir' : 'Plus tard';

  return (
    <div className="space-y-5">
      <header className="anim-rise space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="h-title text-4xl">{title}</h1>
          {(mode === 'day' || mode === 'week') && (
            <div className="flex items-center">
              <button className="icon-btn" onClick={() => step(-1)} aria-label="Précédent">
                <ChevronLeft size={20} />
              </button>
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setSel(today)}>
                Aujourd'hui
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
      </header>

      {mode === 'day' && <DayView date={sel} all={all} ctx={ctx} finance={finance} />}
      {mode === 'week' && <WeekView sel={sel} all={all} ctx={ctx} finance={finance} wide={wide} onPick={(d) => (setSel(d), setMode('day'))} />}
      {mode === 'upcoming' && <ReviewCard onOpen={() => setReviewing(true)} />}
      {mode === 'upcoming' && <UpcomingView all={all} ctx={ctx} projectsArr={projectsArr} />}
      {reviewing && <WeeklyReview today={today} logs={logs as DayLog[]} all={all} trackers={trackers} onClose={() => setReviewing(false)} />}
      {mode === 'inbox' && <InboxView all={all} ctx={ctx} />}
    </div>
  );
}

function DayView({ date, all, ctx, finance }: { date: ISODate; all: Task[]; ctx: DayCtx; finance: ReturnType<typeof useFinance> }) {
  const [sub, setSub] = useState<'planning' | 'list' | 'priorities'>('planning');
  const day = useMemo(() => expandTasks(all, date, date), [all, date]);
  const due = all.filter((t) => isOpen(t) && t.dueDate === date);
  const pay = financeOccurrencesIn(finance, date, date);
  return (
    <div className="space-y-5">
      <Segmented
        value={sub}
        onChange={setSub}
        className="max-w-md"
        options={[
          { value: 'planning', label: 'Planning' },
          { value: 'list', label: 'Liste' },
          { value: 'priorities', label: 'Priorités' },
        ]}
      />
      {due.length > 0 && (
        <Section title="Échéances ce jour">
          <TaskList tasks={due} ctx={ctx} showDate />
        </Section>
      )}
      {pay.length > 0 && (
        <Section title="Prélèvements et revenus">
          <PaymentsList items={pay} onToggle={togglePayment} />
        </Section>
      )}
      {sub === 'planning' && <Planning tasks={day} ctx={ctx} date={date} />}
      {sub === 'list' && <DayAgenda tasks={day} ctx={ctx} date={date} empty="Rien de prévu ce jour-là." />}
      {sub === 'priorities' && <PriorityBoard tasks={day} ctx={ctx} />}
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

function WeekView({ sel, all, ctx, finance, wide, onPick }: { sel: ISODate; all: Task[]; ctx: DayCtx; finance: ReturnType<typeof useFinance>; wide: boolean; onPick: (d: ISODate) => void }) {
  const start = weekStart(sel);
  const days = range(start, addDays(start, 6));
  const tasks = useMemo(() => expandTasks(all, start, addDays(start, 6)), [all, start]);
  const pay = financeOccurrencesIn(finance, start, addDays(start, 6));
  const [dragOver, setDragOver] = useState<string | null>(null);

  return (
    // 7 colonnes rendaient les titres illisibles (« Re… ») : 2 colonnes sur iPad, 3 sur grand écran, chaque jour garde sa largeur de lecture.
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {days.map((d, i) => {
        const items = tasks.filter((t) => spansDay(t, d));
        const dpay = pay.filter((p) => p.date === d);
        const load = loadOf(items);
        const isToday = d === ctx.today;
        return (
          <div
            key={d}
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
            className={`card flex flex-col gap-2 p-2.5 transition ${isToday ? 'ring-2 ring-rasp/40' : ''} ${dragOver === d ? 'bg-blush/60' : ''} ${wide ? 'min-h-[180px]' : ''}`}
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
                <div className={t.kind === 'task' && isOpen(t) && !wide ? 'pr-[4.25rem]' : ''}>
                  <TaskItem t={t} today={ctx.today} day={d} cat={t.categoryId ? ctx.cats.get(t.categoryId) : undefined} compact />
                </div>
                {t.kind === 'task' && isOpen(t) && (
                  <div className={`absolute right-1 top-1/2 flex -translate-y-1/2 gap-0.5 ${wide ? 'opacity-0 group-hover:opacity-100' : ''}`}>
                    <button
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-blush text-plum"
                      onClick={() => quickMove(t, addDays(d, -1), 'Déplacée la veille')}
                      aria-label="Déplacer au jour précédent"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-blush text-plum"
                      onClick={() => quickMove(t, addDays(d, 1), 'Déplacée au lendemain')}
                      aria-label="Déplacer au jour suivant"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            ))}
            {dpay.map((p) => (
              <div key={p.refId} className={`rounded-lg bg-blush/60 px-2 py-1 text-plum text-sm`}>
                {p.refType === 'income' ? '+' : '−'}
                {eur(p.planned)} · {p.label}
                {p.confirmed === undefined && p.refType === 'fixed' ? ' (à confirmer)' : ''}
              </div>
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
