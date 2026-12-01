import { Star, CalendarClock, CalendarPlus, Check, ChevronDown, Clock, FolderHeart, History, ListChecks, MapPin, Repeat, X } from 'lucide-react';
import { useState } from 'react';
import type { Category } from '../db/types';
import { addDays, diffDays, fmt, relativeDay } from '../lib/dates';
import { OUTCOME_LABEL, reschedule, setOutcome, undoReschedule } from '../lib/agenda';
import { PrioIcon } from './PrioIcon';
import { PRIORITY_SHORT, isStuck, isMultiDay, stayDay, isPostponed, needsOutcome, postponeCount, setDone, toggleSubtask, type TaskView } from '../lib/tasks';
import { MoveSheet } from './MoveSheet';
import { openEditor } from '../lib/ui-store';
import { toast } from './ui';

export function TaskItem({
  t,
  cat,
  projectName,
  today,
  day,
  compact,
  showDate,
  inGroup,
  flat,
  star,
}: {
  t: TaskView;
  cat?: Category;
  projectName?: string;
  today: string;
  day?: string;
  compact?: boolean;
  showDate?: boolean;
  /** Déjà rangée sous son en-tête de priorité : inutile de répéter l'étiquette. */
  inGroup?: boolean;
  /** Ligne d'une liste (boîte de tâches) : sans carte ni ombre, séparée par un filet. */
  flat?: boolean;
  /** Fait partie des « 3 essentiels » du jour. */
  star?: boolean;
}) {
  const isEvent = t.kind === 'event';
  const [moving, setMoving] = useState(false);
  const [showSub, setShowSub] = useState(false);
  const openMove = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMoving(true);
  };
  const closedOther = !!t.outcome && t.outcome !== 'happened';
  const done = t.status === 'done' || (isEvent && t.outcome === 'happened');
  const now = new Date();
  const ask = needsOutcome(t, today, now.getHours() * 60 + now.getMinutes());
  const stuck = !t.virtual && isStuck(t);
  const outcome = async (e: React.MouseEvent, o: 'happened' | 'cancelled' | 'noshow' | 'dropped' | undefined, msg: string) => {
    e.stopPropagation();
    await setOutcome(t, o);
    toast(msg, { label: 'Annuler', run: () => setOutcome({ ...t, virtual: false }, t.outcome) });
  };
  const sub = t.subtasks.length ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}` : null;
  const dueSoon = t.dueDate && !done ? diffDays(t.dueDate, today) : null;
  const toggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await setDone(t, !done);
    if (!done) toast('Cochée', { label: 'Annuler', run: () => setDone({ ...t, virtual: false }, false) });
  };
  const canMove = !done && !closedOther && !t.outcome;
  return (
    <>
    <div
      role="button"
      tabIndex={0}
      onClick={() => openEditor({ type: 'task', task: t })}
      onKeyDown={(e) => e.key === 'Enter' && openEditor({ type: 'task', task: t })}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/task', JSON.stringify(t))}
      className={`${isEvent ? '' : `prio-${t.priority}`} group flex w-full cursor-pointer items-start gap-3 text-left transition ${
        flat ? 'rounded-xl px-1.5 py-2.5 hover:bg-blush/40' : `rounded-2xl border border-line/70 bg-card shadow-soft hover:border-mauve/60 ${compact ? 'px-2.5 py-2' : 'px-3.5 py-3'}`
      } ${done || closedOther ? 'opacity-60' : ''}`}
      style={flat ? undefined : { borderLeft: `4px solid ${isEvent ? cat?.color || 'rgb(var(--c-mauve))' : 'var(--p)'}` }}
      data-testid="task-item"
    >
      {isEvent ? (
        <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${done ? 'bg-rasp text-onaccent' : 'bg-blush text-plum'}`}>
          {done ? <Check size={13} strokeWidth={3} /> : closedOther ? <X size={13} /> : <Clock size={13} />}
        </span>
      ) : closedOther ? (
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blush text-soft">
          <X size={13} />
        </span>
      ) : (
        <button
          onClick={toggle}
          aria-label={done ? 'Marquer comme non faite' : 'Marquer comme faite'}
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center relative rounded-full border-2 after:absolute after:-inset-2.5 after:content-[''] transition ${
            done ? 'anim-pop border-rasp bg-rasp text-onaccent' : 'hover:bg-[var(--p2)]'
          }`}
          style={done ? undefined : { borderColor: 'var(--p)' }}
        >
          {done && <Check size={14} strokeWidth={3} />}
        </button>
      )}
      <div className="min-w-0 flex-1">
        {compact && t.time && <div className="text-xs font-semibold tabular-nums text-soft">{t.time}</div>}
        <div className={`${compact ? 'line-clamp-2' : 'truncate'} text-[15px] font-medium ${(done && !isEvent) || closedOther ? 'line-through' : ''}`} title={t.title}>
          {star && <Star size={13} className="-mt-0.5 mr-1 inline text-rasp" fill="currentColor" aria-label="Essentiel du jour" />}
          {t.title}
        </div>
        {!compact && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-soft">
            {showDate && t.date && !isMultiDay(t) && <span>{relativeDay(t.date, today)}</span>}
            {isMultiDay(t) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-blush px-1.5 font-medium text-plum" data-testid="stay">
                {stayDay(t, day || today) ? `jour ${stayDay(t, day || today)!.n} sur ${stayDay(t, day || today)!.total} · ` : ''}du {fmt(t.date!, 'EEE d')} au {fmt(t.endDate!, 'EEE d MMM')}
              </span>
            )}
            {t.time && (!isMultiDay(t) || (day || today) === t.date) && (
              <span className="inline-flex items-center gap-1">
                <Clock size={11} />
                {isMultiDay(t) ? `arrivée ${t.time}` : t.time}
                {t.duration && !isMultiDay(t) ? ` · ${t.duration} min` : ''}
              </span>
            )}
            {t.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={11} />
                {t.location}
              </span>
            )}
            {cat && (
              // Pastille de couleur + texte neutre : lisible dans les deux ambiances, quelle que soit la couleur choisie.
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ background: cat.color }} />
                {cat.name}
              </span>
            )}
            {t.outcome && <span className="font-medium text-plum" data-testid="outcome">{OUTCOME_LABEL[t.outcome]}</span>}
            {!isEvent && !closedOther && !done && !inGroup && (
              <span className="prio-pill" data-testid="prio-pill">
                <PrioIcon p={t.priority} size={11} />
                {PRIORITY_SHORT[t.priority]}
              </span>
            )}
            {isPostponed(t) && !done && !t.outcome && t.originalDate && (
              <span className="inline-flex items-center gap-1 rounded-full bg-blush px-1.5 text-plum">
                <History size={11} /> prévue {relativeDay(t.originalDate, today).toLowerCase()}
              </span>
            )}
            {dueSoon !== null && (
              <span className={dueSoon < 0 ? 'font-medium text-red-600' : dueSoon <= 2 ? 'text-rasp' : ''}>
                Échéance {relativeDay(t.dueDate!, today).toLowerCase()}
              </span>
            )}
            {(t.seriesId || t.recurrence) && <Repeat size={11} aria-label="Récurrente" />}
            {projectName && (
              <span className="inline-flex items-center gap-1">
                <FolderHeart size={11} />
                {projectName}
              </span>
            )}
            {sub && (
              <button
                type="button"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium transition ${showSub ? 'bg-plum text-onaccent' : 'bg-blush text-plum'}`}
                onClick={(e) => (e.stopPropagation(), setShowSub((v) => !v))}
                aria-expanded={showSub}
                data-testid="subtasks-toggle"
              >
                <ListChecks size={12} /> {sub} sous-tâches
                <ChevronDown size={12} className={`transition ${showSub ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
        )}
        {showSub && sub && (
          <ul className="mt-2 space-y-1" data-testid="subtasks-list" onClick={(e) => e.stopPropagation()}>
            {t.subtasks.map((st) => (
              <li key={st.id}>
                <button
                  type="button"
                  className="flex min-h-[36px] w-full items-center gap-2.5 rounded-xl px-1.5 text-left text-sm hover:bg-blush/50"
                  onClick={async () => {
                    const next = await toggleSubtask(t, st.id);
                    if (!done && next.every((x) => x.done))
                      toast('Toutes les sous-tâches sont faites', { label: 'Cocher la tâche', run: () => setDone({ ...t, virtual: false, subtasks: next }, true) });
                  }}
                  aria-pressed={st.done}
                  data-testid="subtask-item"
                >
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 ${st.done ? 'border-plum bg-plum text-onaccent' : 'border-mauve'}`}>
                    {st.done && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className={st.done ? 'text-soft line-through' : ''}>{st.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {ask && (
          <div className="mt-2 flex flex-wrap gap-1.5" data-testid="ask-outcome">
            <button className="chip chip-on min-h-[34px] py-1 text-xs" onClick={(e) => outcome(e, 'happened', 'Noté, ça a eu lieu')} data-testid="outcome-happened">
              <Check size={13} strokeWidth={3} /> A eu lieu
            </button>
            <button className="chip min-h-[34px] py-1 text-xs" onClick={(e) => outcome(e, 'cancelled', 'Noté comme annulé')} data-testid="outcome-cancelled">
              Annulé
            </button>
            <button className="chip min-h-[34px] py-1 text-xs" onClick={(e) => outcome(e, 'noshow', 'Noté : tu n’as pas pu y aller')} data-testid="outcome-noshow">
              Pas pu y aller
            </button>
            <button className="chip min-h-[34px] py-1 text-xs" onClick={openMove} data-testid="outcome-moved">
              <CalendarClock size={13} /> Déplacé
            </button>
          </div>
        )}
        {stuck && (
          <div className="mt-2 space-y-1.5" data-testid="stuck">
            <p className="text-xs text-soft">Reportée {postponeCount(t)} fois. On en fait quoi ?</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                className="chip min-h-[34px] py-1 text-xs"
                onClick={async (e) => {
                  e.stopPropagation();
                  const before = { ...t };
                  const tomorrow = addDays(today, 1);
                  await reschedule(t, tomorrow, undefined, today);
                  toast('Gardée pour demain', { label: 'Annuler', run: () => undoReschedule(before) });
                }}
                data-testid="stuck-tomorrow"
              >
                Garder pour demain
              </button>
              <button
                className="chip min-h-[34px] py-1 text-xs"
                onClick={openMove}
                data-testid="stuck-date"
              >
                Choisir une date
              </button>
              <button
                className="chip min-h-[34px] py-1 text-xs"
                onClick={async (e) => {
                  e.stopPropagation();
                  const before = { ...t };
                  await reschedule(t, undefined, undefined, today);
                  toast('Rangée dans « Plus tard »', { label: 'Annuler', run: () => undoReschedule(before) });
                }}
              >
                Ranger dans Plus tard
              </button>
              {t.priority === 'must' && (
                <button className="chip min-h-[34px] py-1 text-xs" onClick={(e) => outcome(e, 'dropped', 'Retirée de ta liste')} data-testid="outcome-dropped">
                  Plus nécessaire
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      {canMove && !ask && !compact && (
        <button
          className="-mr-1.5 -mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-soft transition hover:bg-blush hover:text-plum"
          onClick={openMove}
          aria-label={t.date ? 'Déplacer' : 'Ajouter une date'}
          title={t.date ? 'Déplacer' : 'Ajouter une date'}
          data-testid="move-btn"
        >
          {t.date ? <CalendarClock size={17} /> : <CalendarPlus size={17} />}
        </button>
      )}
    </div>
    {moving && <MoveSheet t={t} today={today} onClose={() => setMoving(false)} />}
    </>
  );
}
