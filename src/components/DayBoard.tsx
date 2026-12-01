// La journée en deux zones qui ne se mélangent jamais (01/12/2026, « tout se mélange avec le calendrier ») :
// - « Mon agenda » : ce qui a lieu à une heure (rendez-vous, séjours). Une heure à gauche, pas de case à cocher.
// - « Mes tâches » : trois boîtes toujours à la même place, Urgent, Rapide, Peut attendre. On coche.
// Une tâche avec une heure reste une tâche : elle vit dans sa boîte, son heure en petit.
import { CalendarClock, CalendarDays, ChevronDown, ListChecks, MapPin, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import type { DayLog, ISODate, Priority } from '../db/types';
import { minToTime, timeToMin } from '../lib/dates';
import { OUTCOME_LABEL } from '../lib/agenda';
import { PRIORITY_HINT, PRIORITY_LABEL, isClosed, isMultiDay, stayDay, type TaskView } from '../lib/tasks';
import { openEditor } from '../lib/ui-store';
import type { DayCtx } from './DayViews';
import { EssentialsPicker, essentialsOf, suggestOrder } from './Essentials';
import { MoveSheet } from './MoveSheet';
import { PrioIcon } from './PrioIcon';
import { TaskItem } from './TaskItem';

const PRIOS: Priority[] = ['must', 'should', 'could'];

/** Les rendez-vous d'un jour, dans l'ordre des heures, avec un trait « maintenant » aujourd'hui. */
export function AgendaCard({ events, ctx, date, action }: { events: TaskView[]; ctx: DayCtx; date: ISODate; action?: React.ReactNode }) {
  const ongoing = (t: TaskView) => isMultiDay(t) && !!t.date && t.date < date;
  const allDay = events.filter((t) => !t.time || ongoing(t));
  const timed = events.filter((t) => t.time && !ongoing(t)).sort((a, b) => a.time!.localeCompare(b.time!));
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const isToday = date === ctx.today;
  const firstFuture = timed.findIndex((t) => timeToMin(t.time!) > nowMin);
  const nowAt = !isToday || !timed.length ? -1 : firstFuture === -1 ? timed.length : firstFuture;
  const nowLine = (
    <div className="flex items-center gap-2 py-1" data-testid="now-line" key="now">
      <span className="w-12 shrink-0 text-right text-[11px] font-semibold tabular-nums text-rasp">{minToTime(nowMin)}</span>
      <span className="h-2 w-2 shrink-0 rounded-full bg-rasp" />
      <span className="h-px flex-1 bg-rasp/50" />
    </div>
  );
  return (
    <section className="agenda-card" data-testid="agenda-card">
      <header className="flex items-center gap-2.5 px-4 pb-2 pt-3.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-hero text-onhero">
          <CalendarDays size={15} />
        </span>
        <h2 className="font-serif text-[20px] text-plum">Mon agenda</h2>
        <span className="text-xs text-soft">{events.length ? `${events.length} rendez-vous` : ''}</span>
        <span className="ml-auto">{action}</span>
      </header>
      {!events.length ? (
        <button className="flex w-full items-center gap-2 px-4 pb-4 pt-1 text-left text-sm text-soft" onClick={() => openEditor({ type: 'task', defaults: { date, kind: 'event' } })} data-testid="agenda-empty">
          Aucun rendez-vous{isToday ? ' aujourd’hui' : ''}. <span className="font-medium text-rasp">+ Rendez-vous</span>
        </button>
      ) : (
        <div className="px-2 pb-2.5" data-testid="agenda-timed">
          {allDay.map((t) => (
            <AgendaRow key={t.id} t={t} ctx={ctx} date={date} />
          ))}
          {timed.map((t, i) => [i === nowAt ? nowLine : null, <AgendaRow key={t.id} t={t} ctx={ctx} date={date} past={isToday && timeToMin(t.time!) + (t.duration || 30) <= nowMin} />])}
          {nowAt === timed.length && nowLine}
        </div>
      )}
    </section>
  );
}

/** Une ligne d'agenda : l'heure (ou « journée »), un trait de la couleur de la catégorie, le titre et le lieu. */
export function AgendaRow({ t, ctx, date, past, compact }: { t: TaskView; ctx: DayCtx; date: ISODate; past?: boolean; compact?: boolean }) {
  const cat = t.categoryId ? ctx.cats.get(t.categoryId) : undefined;
  const stay = isMultiDay(t) ? stayDay(t, date) : null;
  const end = t.time && t.duration && !isMultiDay(t) ? timeToMin(t.time) + t.duration : undefined;
  const closed = !!t.outcome && t.outcome !== 'happened';
  const [moving, setMoving] = useState(false);
  const canMove = !compact && !t.outcome && !(stay && stay.n > 1);
  return (
    <div
      className="relative"
      data-testid="planning-item"
      draggable={compact && !(stay && stay.n > 1)}
      onDragStart={compact ? (e) => e.dataTransfer.setData('text/task', JSON.stringify(t)) : undefined}
    >
    <button
      className={`flex w-full items-stretch gap-2.5 rounded-xl px-2 text-left transition hover:bg-blush/40 ${compact ? 'py-1' : 'py-2'} ${canMove ? 'pr-11' : ''} ${past || closed ? 'opacity-55' : ''}`}
      onClick={() => openEditor({ type: 'task', task: t })}
    >
      <span className={`shrink-0 text-right leading-tight tabular-nums ${compact ? 'w-10 pt-0.5' : 'w-12 pt-0.5'}`}>
        {t.time && !(stay && stay.n > 1) ? (
          <>
            <span className={`block font-semibold text-plum ${compact ? 'text-[13px]' : 'text-[15px]'}`}>{t.time}</span>
            {end !== undefined && end < 1440 && !compact && <span className="block text-[11px] text-soft">{minToTime(end)}</span>}
          </>
        ) : (
          <span className="block text-[11px] font-medium uppercase tracking-wide text-soft">journée</span>
        )}
      </span>
      <span className="w-[3px] shrink-0 rounded-full" style={{ background: cat?.color || 'rgb(var(--c-mauve))' }} />
      <span className="min-w-0 flex-1">
        <span className={`block font-medium text-ink ${compact ? 'truncate text-sm' : 'text-[15px]'} ${closed ? 'line-through' : ''}`}>{t.title}</span>
        {!compact && (t.location || stay || cat || t.outcome) && (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-soft">
            {stay && <span>jour {stay.n} sur {stay.total}</span>}
            {t.location && (
              <span className="inline-flex items-center gap-0.5">
                <MapPin size={11} />
                {t.location}
              </span>
            )}
            {cat && <span>{cat.name}</span>}
            {t.outcome && <span className="font-medium text-plum">{OUTCOME_LABEL[t.outcome]}</span>}
          </span>
        )}
      </span>
    </button>
    {canMove && (
      <button
        className="absolute right-1 top-1.5 flex h-9 w-9 items-center justify-center rounded-full text-soft transition hover:bg-blush hover:text-plum"
        onClick={() => setMoving(true)}
        aria-label="Déplacer"
        data-testid="move-btn"
      >
        <CalendarClock size={17} />
      </button>
    )}
    {moving && <MoveSheet t={t} today={ctx.today} onClose={() => setMoving(false)} />}
    </div>
  );
}

/**
 * Les trois boîtes de tâches, toujours affichées et toujours dans le même ordre : on sait où regarder.
 * Les essentiels du jour portent une étoile et passent en tête de leur boîte.
 */
export function TaskBoard({ tasks, ctx, date, log, pickEssentials }: { tasks: TaskView[]; ctx: DayCtx; date: ISODate; log?: DayLog; pickEssentials?: boolean }) {
  const [picking, setPicking] = useState(false);
  const list = tasks.filter((t) => t.kind === 'task' && !(t.outcome && t.outcome !== 'happened'));
  const ess = new Set(essentialsOf(log, tasks).map((t) => t.id));
  const open = list.filter((t) => !isClosed(t));
  const done = list.length - open.length;
  return (
    <section className="space-y-3" data-testid="task-board">
      <header className="flex items-center gap-2.5 px-1">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sunk text-plum">
          <ListChecks size={16} />
        </span>
        <h2 className="whitespace-nowrap font-serif text-[20px] text-plum">Mes tâches</h2>
        <span className="min-w-0 truncate text-xs text-soft">{!list.length ? '' : done === list.length ? 'Tout est fait' : `${list.length - done} à faire${done ? ` · ${done} faite${done > 1 ? 's' : ''}` : ''}`}</span>
        {pickEssentials && open.length > 0 && (
          <button className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium text-rasp hover:bg-blush/60" onClick={() => setPicking(true)} data-testid="essentials-pick">
            <Star size={12} fill={ess.size ? 'currentColor' : 'none'} />
            {ess.size ? `${ess.size} essentiel${ess.size > 1 ? 's' : ''}` : 'Essentiels'}
          </button>
        )}
      </header>
      {PRIOS.map((p) => (
        <TaskBox key={p} p={p} date={date} ctx={ctx} tasks={list.filter((t) => t.priority === p)} ess={ess} />
      ))}
      {picking && <EssentialsPicker today={date} log={log} candidates={[...open].sort(suggestOrder)} onClose={() => setPicking(false)} />}
    </section>
  );
}

const COULD_VISIBLE = 3;

function TaskBox({ p, tasks, ctx, date, ess }: { p: Priority; tasks: TaskView[]; ctx: DayCtx; date: ISODate; ess: Set<string> }) {
  const [all, setAll] = useState(false);
  const sorted = [...tasks].sort(
    (a, b) => Number(isClosed(a)) - Number(isClosed(b)) || Number(ess.has(b.id)) - Number(ess.has(a.id)) || (a.time || '99').localeCompare(b.time || '99'),
  );
  const open = tasks.filter((t) => !isClosed(t)).length;
  const shown = p === 'could' && !all ? sorted.slice(0, COULD_VISIBLE) : sorted;
  const hidden = sorted.length - shown.length;
  return (
    <div className={`prio-${p} taskbox taskbox-${p}`} data-testid={`agenda-prio-${p}`}>
      <div className={`taskbox-head prio-head-${p}`} data-testid={`prio-head-${p}`}>
        <span className="prio-badge">
          <PrioIcon p={p} size={15} />
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="prio-title">{PRIORITY_LABEL[p]}</span>
          <span className="prio-hint">{PRIORITY_HINT[p]}</span>
        </span>
        {tasks.length > 0 && <span className="prio-count">{open}</span>}
        <button
          className="taskbox-add"
          onClick={() => openEditor({ type: 'task', defaults: { date, priority: p, kind: 'task' } })}
          aria-label={`Ajouter une tâche ${PRIORITY_LABEL[p].toLowerCase()}`}
          data-testid={`add-${p}`}
        >
          <Plus size={16} />
        </button>
      </div>
      {tasks.length > 0 ? (
        <div className="taskbox-list">
          {shown.map((t) => (
            <TaskItem
              key={t.id}
              t={t}
              today={ctx.today}
              day={date}
              cat={t.categoryId ? ctx.cats.get(t.categoryId) : undefined}
              projectName={t.projectId ? ctx.projects.get(t.projectId)?.title : undefined}
              inGroup
              flat
              star={ess.has(t.id)}
            />
          ))}
          {hidden > 0 && (
            <button className="prio-more inline-flex items-center gap-1" onClick={() => setAll(true)} data-testid="prio-more">
              <ChevronDown size={14} /> {hidden} de plus
            </button>
          )}
        </div>
      ) : (
        <p className="taskbox-empty">{p === 'must' ? 'Rien d’urgent. Respire.' : p === 'should' ? 'Rien de rapide en attente.' : 'Rien en attente.'}</p>
      )}
    </div>
  );
}

/** Pour la semaine : les tâches d'un jour en une ligne de compteurs (le détail est dans la vue Jour). */
export function TaskCounts({ tasks, onOpen }: { tasks: TaskView[]; onOpen: () => void }) {
  const list = tasks.filter((t) => t.kind === 'task' && !isClosed(t));
  if (!list.length) return null;
  return (
    <button className="flex flex-wrap items-center gap-1.5 rounded-xl px-2 py-1.5 text-left hover:bg-blush/40" onClick={onOpen} data-testid="week-task-counts">
      <span className="w-10 shrink-0" />
      {PRIOS.map((p) => {
        const n = list.filter((t) => t.priority === p).length;
        return n ? (
          <span key={p} className={`prio-${p} prio-pill`} title={PRIORITY_LABEL[p]}>
            <PrioIcon p={p} size={11} />
            {n}
          </span>
        ) : null;
      })}
      <span className="text-xs text-soft">tâche{list.length > 1 ? 's' : ''} à faire</span>
    </button>
  );
}

