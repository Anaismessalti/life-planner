// Aujourd'hui : ce qui compte maintenant, sans salutation ni décor inutile.
// Ordre : ce qui demande une réponse, la journée (rendez-vous puis tâches), les habitudes, ce qui arrive, le journal.
// Le soir, le journal remonte en premier.
import BrandMark from '../components/BrandMark';
import { AlertCircle, CalendarClock, ChevronRight, Settings as Cog } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EveningCard, EveningRitual, OnThisDay } from '../components/Memories';
import { EssentialsCard, essentialsOf } from '../components/Essentials';
import { ReviewCard, WeeklyReview, weekFocus } from '../components/WeeklyReview';
import { reviewDue } from '../lib/weekly';
import { DayAgenda, PaymentsList, TaskList, type DayCtx } from '../components/DayViews';
import { HabitsWeek } from '../components/TodayJournal';
import { PrayerCard } from '../components/Prayers';
import { TaskItem } from '../components/TaskItem';
import { PrioIcon } from '../components/PrioIcon';
import { Section, toast } from '../components/ui';
import type { DayLog, Task } from '../db/types';
import { setOutcome } from '../lib/agenda';
import { addDays, capitalize, fmt, monthOf, relativeDay } from '../lib/dates';
import { eur, financeOccurrencesIn, monthSummary, togglePayment } from '../lib/finance';
import { useAllTasks, useCategoryMap, useFinance, useNow, useProjects, useToday } from '../lib/hooks';
import { quoteOfDay } from '../lib/quotes';
import { PRIORITY_SHORT, dayProgress, expandTasks, isOpen, needsOutcome, type TaskView } from '../lib/tasks';
import { navigate, openEditor } from '../lib/ui-store';
import { useDayLogs, useTrackers } from './Journal';

/** Au-delà, la journée est irréaliste : on le dit, sans dramatiser. */
const MUST_MAX = 3;

export function TodayPage() {
  const today = useToday();
  const all = useAllTasks();
  const cats = useCategoryMap();
  const projectsArr = useProjects();
  const finance = useFinance();
  const logs = useDayLogs();
  const trackers = useTrackers();

  const projects = useMemo(() => new Map(projectsArr.map((p) => [p.id, p])), [projectsArr]);
  const ctx: DayCtx = { today, cats, projects };
  const now = useNow();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const evening = now.getHours() >= 18;

  const day = useMemo(() => expandTasks(all, today, today), [all, today]);
  const tasks = day.filter((t) => t.kind === 'task');
  const openTasks = tasks.filter(isOpen);
  const must = openTasks.filter((t) => t.priority === 'must');
  const progress = dayProgress(day);
  const nextEvent = day.filter((t) => t.kind === 'event' && t.time && !t.outcome && !needsOutcome(t, today, nowMin)).sort((a, b) => a.time!.localeCompare(b.time!))[0];

  // Rendez-vous passés sans réponse (60 derniers jours) : « ça s'est passé ? ». Les 3 derniers jours d'abord,
  // les plus anciens restent accessibles d'un geste (avant : ils disparaissaient au bout de 14 jours sans être comptés).
  const [showOld, setShowOld] = useState(false);
  const pendingAll = useMemo(
    () => expandTasks(all, addDays(today, -60), today).filter((t) => needsOutcome(t, today, nowMin)),
    [all, today, nowMin],
  );
  const recentFrom = addDays(today, -3);
  const isRecent = (t: TaskView) => (t.endDate || t.date || today) >= recentFrom;
  const toConfirm = showOld ? pendingAll : pendingAll.filter(isRecent);
  const olderCount = pendingAll.length - pendingAll.filter(isRecent).length;
  const tomorrow = useMemo(() => expandTasks(all, addDays(today, 1), addDays(today, 1)).filter((t) => t.kind === 'event' && !t.outcome && t.date === addDays(today, 1)), [all, today]);

  // À surveiller : échéances, argent du jour, budgets, projets.
  const in7 = addDays(today, 7);
  const deadlines = all.filter((t) => isOpen(t) && t.dueDate && t.dueDate <= in7 && !t.recurrence && t.date !== today).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const projectDeadlines = projectsArr.filter((p) => p.dueDate && p.status !== 'done' && p.status !== 'abandoned' && p.dueDate >= today && p.dueDate <= in7);
  const payments = financeOccurrencesIn(finance, today, today).filter((o) => o.confirmed === undefined);
  const budget = useMemo(() => monthSummary(finance, monthOf(today), { today }), [finance, today]);
  const budgetAlerts = budget.byCategory.filter((c) => c.over || (c.used !== undefined && c.used >= 0.9));
  const later = all.filter((t) => isOpen(t) && !t.date && !t.targetMonth && !t.recurrence && t.kind === 'task').length;
  const watchCount = deadlines.length + projectDeadlines.length + payments.length + budgetAlerts.length;

  const todayLog = logs.find((l) => l.id === today);
  const quote = quoteOfDay(today);

  const summary =
    progress.total === 0 && !day.some((t) => t.kind === 'event')
      ? 'Rien de prévu aujourd’hui'
      : openTasks.length === 0 && progress.total > 0
        ? 'Tout est coché pour aujourd’hui'
        : `${openTasks.length} tâche${openTasks.length > 1 ? 's' : ''} à faire aujourd’hui`;

  const confirmAll = async () => {
    const list = [...toConfirm];
    for (const t of list) await setOutcome(t, 'happened');
    toast(`${list.length} rendez-vous notés comme ayant eu lieu`, {
      label: 'Annuler',
      run: async () => {
        for (const t of list) await setOutcome({ ...t, virtual: false }, undefined);
      },
    });
  };

  const [ritual, setRitual] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const focus = weekFocus(logs as DayLog[], today);
  const showReview = reviewDue(today, now.getHours(), logs as DayLog[]);
  const essentialIds = new Set(essentialsOf(todayLog, day).map((t) => t.id));
  const trackerName = (id: string) => trackers.find((t) => t.id === id)?.name;

  return (
    <div className="space-y-6">
      <header className="anim-rise">
        <div className="flex items-start justify-between gap-4">
          <h1 className="h-title text-4xl md:text-5xl" data-testid="today-title">
            {capitalize(fmt(today, 'EEEE d MMMM'))}
          </h1>
          <button className="icon-btn md:hidden" onClick={() => navigate('settings')} aria-label="Paramètres">
            <Cog size={20} />
          </button>
        </div>
        <div className="mt-1 flex items-end justify-between gap-3">
          <p className="font-serif text-[17px] italic text-soft">{quote}</p>
          <BrandMark className="-mb-3 h-14 w-14 shrink-0 text-plum md:h-16 md:w-16" />
        </div>
      </header>

      {/* Le seul bloc sombre de l'écran : ce qui compte maintenant, en une phrase. */}
      <div className="anim-rise card-hero px-5 py-4" data-testid="today-summary">
        <div className="font-serif text-[26px] leading-tight">{summary}</div>
        <div className="mt-1 text-sm text-misty dark:text-onhero/75">
          {nextEvent ? (
            <>
              Prochain rendez-vous à {nextEvent.time} · <span className="font-medium">{nextEvent.title}</span>
            </>
          ) : day.some((t) => t.kind === 'event') ? (
            'Plus de rendez-vous aujourd’hui'
          ) : (
            'Aucun rendez-vous aujourd’hui'
          )}
        </div>
        {openTasks.length > 0 && (
          <div className="mt-3.5 grid grid-cols-3 gap-2" data-testid="today-prio-tally">
            {(['must', 'should', 'could'] as const).map((p) => {
              const n = openTasks.filter((t) => t.priority === p).length;
              return (
                <button
                  key={p}
                  className={`flex items-center gap-2 rounded-xl px-2.5 py-2 text-left transition active:scale-95 ${n ? 'bg-onhero/[0.13]' : 'bg-onhero/[0.05] opacity-60'}`}
                  onClick={() => document.querySelector(`[data-testid=agenda-prio-${p}]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  disabled={!n}
                  data-testid={`tally-${p}`}
                >
                  <span className="min-w-0 leading-none">
                    <span className="flex items-center gap-1.5">
                      <PrioIcon p={p} size={14} className="shrink-0 opacity-90" />
                      <span className="font-serif text-[22px] tabular-nums">{n}</span>
                    </span>
                    <span className="mt-1 block whitespace-nowrap text-[11.5px] text-onhero/85">{PRIORITY_SHORT[p]}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {focus && (
        <p className="-mt-2 text-center text-sm text-soft" data-testid="week-focus">
          Cap de la semaine : <span className="font-serif text-[16px] italic text-plum">{focus}</span>
        </p>
      )}

      {showReview && <ReviewCard onOpen={() => setReviewing(true)} />}

      <PrayerCard today={today} log={todayLog} />

      {/* Un seul rituel, le soir : humeur, une phrase, HENDAYE si besoin, demain. */}
      {evening && <EveningCard today={today} log={todayLog} onOpen={() => setRitual(true)} />}

      <EssentialsCard today={today} log={todayLog} day={day} ctx={ctx} morning={now.getHours() < 12} late={now.getHours() >= 15} />

      {pendingAll.length > 0 && (
        <Section
          title="Ça s’est passé ?"
          action={
            toConfirm.length > 1 ? (
              <button className="btn-soft py-1.5 text-xs" onClick={confirmAll} data-testid="confirm-all">
                Tout a eu lieu
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2" data-testid="to-confirm">
            {toConfirm.map((t) => (
              <TaskItem key={t.id} t={t} today={today} cat={t.categoryId ? cats.get(t.categoryId) : undefined} showDate />
            ))}
          </div>
          {olderCount > 0 && !showOld && (
            <button className="btn-ghost -ml-2 py-1 text-xs" onClick={() => setShowOld(true)} data-testid="confirm-older">
              {olderCount} plus ancien{olderCount > 1 ? 's' : ''} sans réponse
            </button>
          )}
        </Section>
      )}

      {must.length > MUST_MAX && (
        <div className="card flex gap-3 p-3 text-sm" data-testid="overload">
          <AlertCircle size={18} className="mt-0.5 shrink-0 text-rasp" />
          <p>
            {must.length} tâches « absolument » aujourd’hui, c’est beaucoup pour une seule journée. Garde les {MUST_MAX} qui comptent vraiment et passe les autres en « rapidement » (touche une tâche pour changer sa priorité).
          </p>
        </div>
      )}

      <Section
        title="Au programme"
        action={
          <button className="btn-soft py-1.5 text-xs" onClick={() => openEditor({ type: 'task', defaults: { date: today } })}>
            + Ajouter
          </button>
        }
      >
        <DayAgenda tasks={day.filter((t) => !needsOutcome(t, today, nowMin) && !essentialIds.has(t.id))} ctx={ctx} empty="Rien de prévu aujourd’hui. Profite, ou ajoute ce qui te trotte dans la tête." />
      </Section>

      <HabitsWeek today={today} logs={logs as DayLog[]} trackers={trackers} />

      {evening && tomorrow.length > 0 && (
        <Section title="Demain">
          <TaskList tasks={tomorrow} ctx={ctx} />
        </Section>
      )}

      {watchCount > 0 && (
        <Section title="À garder en tête">
          <div className="space-y-2" data-testid="watch">
            {budgetAlerts.map((c) => (
              <button key={c.id} onClick={() => navigate('budget')} className="flex w-full items-center gap-3 rounded-2xl bg-blush/50 px-3.5 py-2.5 text-left text-sm">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                <span className="flex-1">
                  {c.over ? `Budget ${c.name.toLowerCase()} dépassé de ${eur(c.over)}` : `Budget ${c.name.toLowerCase()} : il reste ${eur(c.left || 0)}`}
                </span>
                <ChevronRight size={15} className="text-soft" />
              </button>
            ))}
            {payments.length > 0 && <PaymentsList items={payments} onToggle={togglePayment} />}
            {deadlines.length > 0 && <TaskList tasks={deadlines} ctx={ctx} showDate />}
            {projectDeadlines.map((p) => (
              <button key={p.id} onClick={() => navigate('projects', p.id)} className="flex w-full items-center gap-3 rounded-2xl bg-blush/50 px-3.5 py-2.5 text-left text-sm">
                <CalendarClock size={16} className="text-rasp" />
                <span className="flex-1 font-medium">Projet « {p.title} » : échéance {relativeDay(p.dueDate!, today).toLowerCase()}</span>
              </button>
            ))}
          </div>
        </Section>
      )}

      {later > 0 && (
        <button className="flex w-full items-center justify-between rounded-2xl px-1 text-sm text-soft" onClick={() => navigate('calendar', 'inbox')} data-testid="later-link">
          <span>
            {later} chose{later > 1 ? 's' : ''} en attente dans « Plus tard »
          </span>
          <ChevronRight size={15} />
        </button>
      )}

      <OnThisDay logs={logs as DayLog[]} today={today} trackerName={trackerName} />
      {reviewing && <WeeklyReview today={today} logs={logs as DayLog[]} all={all} trackers={trackers} onClose={() => setReviewing(false)} />}
      {ritual && <EveningRitual today={today} log={todayLog} allTasks={all} onClose={() => setRitual(false)} />}
    </div>
  );
}

export type { Task, TaskView };
