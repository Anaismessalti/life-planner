import { Inbox, Receipt } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Category, Project } from '../db/types';
import { timeToMin, todayISO } from '../lib/dates';
import { reschedule, undoReschedule } from '../lib/agenda';
import { eur, parseAmount, setPaymentAmount, type Occurrence } from '../lib/finance';
import { isClosed, isMultiDay, type TaskView } from '../lib/tasks';
import { openEditor } from '../lib/ui-store';
import { TaskItem } from './TaskItem';
import { Empty, toast } from './ui';

export interface DayCtx {
  today: string;
  cats: Map<string, Category>;
  projects: Map<string, Project>;
  /** Jour affiché (pour « jour 2 sur 3 » d'un séjour), aujourd'hui par défaut. */
  day?: string;
}

export function TaskList({ tasks, ctx, showDate, empty, inGroup }: { tasks: TaskView[]; ctx: DayCtx; showDate?: boolean; empty?: string; inGroup?: boolean }) {
  if (!tasks.length) return empty ? <Empty icon={<Inbox size={20} />}>{empty}</Empty> : null;
  return (
    <div className="space-y-2">
      {tasks.map((t) => (
        <TaskItem
          key={t.id}
          t={t}
          today={ctx.today}
          day={ctx.day}
          cat={t.categoryId ? ctx.cats.get(t.categoryId) : undefined}
          projectName={t.projectId ? ctx.projects.get(t.projectId)?.title : undefined}
          showDate={showDate}
          inGroup={inGroup}
        />
      ))}
    </div>
  );
}

const HOUR = 52;

/** Clos : tâche faite ou rendez-vous annulé / pas venu (un rendez-vous « a eu lieu » reste à sa place). */
const isDayClosed = (t: TaskView) => (t.kind === 'task' && isClosed(t)) || (t.kind === 'event' && !!t.outcome && t.outcome !== 'happened');

/** Planning vertical heure par heure : la grille se resserre autour de ce qui est prévu au lieu d'afficher 7 h – 22 h. */
export function Planning({ tasks: all, ctx, date }: { tasks: TaskView[]; ctx: DayCtx; date: string }) {
  const tasks = all.filter((t) => !isDayClosed(t));
  const ongoing = (t: TaskView) => isMultiDay(t) && !!t.date && t.date < date;
  const timed = tasks.filter((t) => t.time && !ongoing(t));
  const allDay = tasks.filter((t) => (!t.time || ongoing(t)) && t.kind === 'event');
  const untimed = tasks.filter((t) => !t.time && t.kind === 'task');
  const startH = timed.length ? Math.max(0, Math.min(8, ...timed.map((t) => Math.floor(timeToMin(t.time!) / 60) - 1))) : 8;
  const endH = timed.length ? Math.min(24, Math.max(18, ...timed.map((t) => Math.ceil((timeToMin(t.time!) + (t.duration || 30)) / 60) + 1))) : 20;
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);

  // Répartition en colonnes quand des éléments se chevauchent
  const laid = useMemo(() => {
    const items = timed
      .map((t) => ({ t, s: timeToMin(t.time!), e: timeToMin(t.time!) + Math.max(t.duration || 30, 25) }))
      .sort((a, b) => a.s - b.s);
    const lanes: number[] = [];
    const out = items.map((it) => {
      let lane = lanes.findIndex((end) => end <= it.s);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(it.e);
      } else lanes[lane] = it.e;
      return { ...it, lane };
    });
    return { out, n: Math.max(1, lanes.length) };
  }, [timed]);

  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const showNow = date === ctx.today && nowMin >= startH * 60 && nowMin <= endH * 60;

  return (
    <div className="space-y-3">
      {allDay.length > 0 && (
        <div className="space-y-2">
          <div className="label">Toute la journée</div>
          <TaskList tasks={allDay} ctx={ctx} />
        </div>
      )}
      {untimed.length > 0 && (
        <div className="space-y-2">
          <div className="label">À caser dans la journée</div>
          <TaskList tasks={untimed} ctx={ctx} />
        </div>
      )}
      <div className="card relative overflow-hidden p-0">
        <div className="relative" style={{ height: hours.length * HOUR }} data-testid="planning-grid">
          {hours.map((h, i) => (
            <button
              key={h}
              className="absolute inset-x-0 flex border-t border-line/70 text-left hover:bg-blush/30"
              style={{ top: i * HOUR, height: HOUR }}
              onClick={() => openEditor({ type: 'task', defaults: { date, time: `${String(h).padStart(2, '0')}:00` } })}
              aria-label={`Ajouter à ${h} h`}
            >
              <span className="w-14 shrink-0 pr-2 pt-1 text-right text-[11px] tabular-nums text-soft">{h}:00</span>
            </button>
          ))}
          {showNow && (
            <div className="pointer-events-none absolute left-12 right-0 z-10 flex items-center" style={{ top: ((nowMin - startH * 60) / 60) * HOUR }}>
              <span className="h-2.5 w-2.5 rounded-full bg-rasp" />
              <span className="h-[2px] flex-1 bg-rasp/70" />
            </div>
          )}
          {laid.out.map(({ t, s, e, lane }) => {
            const cat = t.categoryId ? ctx.cats.get(t.categoryId) : undefined;
            const color = cat?.color || '#B87A88';
            const w = `calc((100% - 3.75rem) / ${laid.n})`;
            return (
              <button
                key={t.id}
                onClick={() => openEditor({ type: 'task', task: t })}
                className={`absolute overflow-hidden rounded-xl px-2.5 py-1.5 text-left text-xs shadow-soft transition hover:brightness-95 ${
                  t.status === 'done' ? 'opacity-50 line-through' : ''
                }`}
                style={{
                  top: ((s - startH * 60) / 60) * HOUR + 1,
                  height: Math.max(((e - s) / 60) * HOUR - 2, 24),
                  left: `calc(3.5rem + ${lane} * ${w})`,
                  width: `calc(${w} - 4px)`,
                  background: `${color}1f`,
                  borderLeft: `3px solid ${color}`,
                }}
                data-testid="planning-item"
              >
                <div className="truncate font-semibold text-ink">{t.title}</div>
                <div className="truncate text-soft">
                  {t.time}
                  {t.kind === 'event' ? ' · rendez-vous' : ''}
                  {t.location ? ` · ${t.location}` : ''}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function PaymentsList({ items, onToggle, compact }: { items: Occurrence[]; onToggle: (o: Occurrence) => void; compact?: boolean }) {
  if (!items.length) return null;
  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {items.map((o) => (
        <PaymentRow key={o.refId + o.date} o={o} onToggle={onToggle} compact={compact} />
      ))}
    </div>
  );
}

/** Une échéance : touche le montant pour indiquer le montant réel (ex. salaire de 1 950 € au lieu de 2 000 €). */
function PaymentRow({ o, onToggle, compact }: { o: Occurrence; onToggle: (o: Occurrence) => void; compact?: boolean }) {
  const [edit, setEdit] = useState(false);
  const [txt, setTxt] = useState('');
  const income = o.refType === 'income';
  const diff = o.confirmed !== undefined && o.confirmed !== o.planned;
  return (
    <div className={`flex items-center rounded-2xl border border-line/70 bg-card shadow-soft ${compact ? 'gap-2.5 px-3 py-2' : 'gap-3 px-3.5 py-2.5'}`} data-testid="payment-row">
      <span className={`flex ${compact ? 'h-7 w-7' : 'h-8 w-8'} shrink-0 items-center justify-center rounded-full ${income ? 'bg-sagetint text-sageink' : 'bg-blush text-plum'}`}>
        <Receipt size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{o.label}</div>
        <div className="text-xs text-soft">
          {o.orphan ? 'historique conservé' : `${compact ? '' : `${income ? 'Revenu' : 'Prélèvement'} · `}${o.confirmed !== undefined ? (income ? 'reçu' : 'payé') : 'non confirmé'}`}
          {diff && !o.orphan && ` · prévu ${eur(o.planned)}`}
        </div>
      </div>
      {edit ? (
        <form
          className="flex items-center gap-1"
          onSubmit={async (e) => {
            e.preventDefault();
            const v = parseAmount(txt);
            if (v === undefined || v < 0) return toast('Montant non reconnu (ex : 1 950,50)');
            await setPaymentAmount(o, v);
            setEdit(false);
            toast(`Montant réel enregistré : ${eur(v)}`);
          }}
        >
          <input autoFocus className="input w-24 py-1.5" inputMode="decimal" value={txt} onChange={(e) => setTxt(e.target.value)} aria-label="Montant réel" data-testid="payment-actual" />
          <button className="chip chip-on text-xs">OK</button>
        </form>
      ) : (
        <button
          className={`text-sm font-semibold underline decoration-dotted underline-offset-4 ${income ? 'text-sageink' : 'text-plum'}`}
          onClick={() => {
            if (o.orphan) return;
            setTxt(String(o.confirmed ?? o.planned).replace('.', ','));
            setEdit(true);
          }}
          aria-label="Modifier le montant réel"
        >
          {income ? '+' : '−'}
          {eur(o.confirmed ?? o.planned)}
        </button>
      )}
      {!o.orphan && !edit && (
        <button className={`chip min-h-[36px] text-xs ${o.confirmed !== undefined ? 'chip-on' : ''}`} onClick={() => onToggle(o)}>
          {o.confirmed !== undefined ? '✓' : 'Confirmer'}
        </button>
      )}
    </div>
  );
}

/** Raccourcis de report rapide (utile sur iPhone où le glisser-déposer n'est pas disponible). */
export async function quickMove(t: TaskView, date: string | undefined, label: string) {
  // Même chemin que « Déplacer » : historique des reports, journal d'un rendez-vous et « Annuler » complet.
  const before = { ...t };
  await reschedule(t, date, date ? t.time : undefined, todayISO());
  toast(label, { label: 'Annuler', run: () => undoReschedule(before) });
}

