import type { Contact, DayLog, ISODate, Tracker } from '../db/types';
import { fmt } from '../lib/dates';
import type { Period } from '../lib/analytics';
import { glance, type CellState, type Glance } from '../lib/glance';
import { useMemo } from 'react';

const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;

/** Une frise d'une case par jour. `fill` : couleur de la case (ou undefined si rien ce jour-là). */
function Strip({ g, fill, big = false, testid }: { g: Glance; fill: (d: ISODate) => string | undefined; big?: boolean; testid?: string }) {
  const style = (st: CellState, color?: string) => {
    if (color) return { background: color };
    if (st === 'noted') return { background: 'rgb(var(--c-sunk))' };
    if (st === 'empty') return { boxShadow: 'inset 0 0 0 1px rgb(var(--c-line))' };
    return { background: 'rgb(var(--c-sunk) / 0.35)' };
  };
  return (
    <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${g.total}, minmax(0, 1fr))` }} data-testid={testid} aria-hidden>
      {g.dates.map((d) => {
        const st = g.cells.get(d)!;
        return <span key={d} className={`${big ? 'h-5 rounded-[4px]' : 'h-2 rounded-[2px]'}`} style={style(st, st === 'noted' ? fill(d) : undefined)} title={d} />;
      })}
    </div>
  );
}

export function GlanceCard({ logs, trackers, contacts, period, today }: { logs: DayLog[]; trackers: Tracker[]; contacts: Contact[]; period: Period; today: ISODate }) {
  const g = useMemo(() => glance(logs, trackers, contacts, period.from, period.to, today), [logs, trackers, contacts, period, today]);
  if (g.elapsed === 0) return null;
  const strips = g.total <= 31;
  const word = period.kind === 'week' ? 'Ma semaine' : period.kind === 'year' ? 'Mon année' : 'Mon mois';
  const ongoing = period.to > today;
  const empty = g.elapsed - g.noted - g.before;
  const kindColor = new Map(g.dayKinds.map((k) => [k.id, k.color]));
  return (
    <section className="anim-rise card space-y-4 p-4" data-testid="glance">
      <div className="space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-serif text-xl font-semibold text-plum">{word} en jours</h3>
          <span className="text-xs text-soft" data-testid="glance-total">
            {g.total} jours{ongoing ? ` · au ${fmt(today, 'd MMM')}` : ''}
          </span>
        </div>
        {g.noted === 0 ? (
          <p className="text-sm text-soft">Rien de noté pour l'instant : remplis ton journal et ton {word.toLowerCase().replace('mon ', '').replace('ma ', '')} se dessine ici.</p>
        ) : (
          g.sentence && (
            <p className="font-serif text-[17px] leading-snug text-ink" data-testid="glance-sentence">
              {g.sentence}
            </p>
          )
        )}
      </div>

      {g.noted > 0 && (
        <>
          <div className="space-y-2" data-testid="glance-days">
            {strips && (
              <div className="space-y-1">
                <Strip g={g} big fill={(d) => (g.dayOf.has(d) ? kindColor.get(g.dayOf.get(d)!) : undefined)} testid="glance-strip" />
                <div className="flex justify-between text-[10px] tabular-nums text-soft">
                  <span>{fmt(g.dates[0], 'd MMM')}</span>
                  <span>{fmt(g.dates[g.dates.length - 1], 'd MMM')}</span>
                </div>
              </div>
            )}
            {g.dayKinds.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {g.dayKinds.map((k) => (
                  <div key={k.id} className="flex items-baseline gap-1.5" data-testid={`glance-kind-${k.id}`}>
                    <span className="h-2.5 w-2.5 self-center rounded-full" style={{ background: k.color }} />
                    <span className="font-serif text-2xl font-semibold tabular-nums text-plum">{k.days}</span>
                    <span className="text-sm text-soft">
                      {k.label}
                      {k.sub && <span className="text-[11px]"> ({k.sub})</span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {(empty > 0 || g.untyped > 0) && (
              <p className="text-[11px] leading-snug text-soft" data-testid="glance-gaps">
                {[empty > 0 && `${plural(empty, 'jour')} sans journal (cases vides)`, g.untyped > 0 && `${plural(g.untyped, 'jour')} noté${g.untyped > 1 ? 's' : ''} sans type de journée (cases grises)`]
                  .filter(Boolean)
                  .join(' · ')}
                . Ils ne comptent jamais comme des « non ».
              </p>
            )}
          </div>

          {g.rows.map((grp) => (
            <div key={grp.id} className="space-y-3 border-t border-line/70 pt-3" data-testid={`glance-group-${grp.id}`}>
              <div className="label">{grp.title}</div>
              {grp.rows.map((r) => (
                <div key={r.id} className="space-y-1.5" data-testid={`glance-row-${r.id}`}>
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-[1.6rem] text-right font-serif text-2xl font-semibold tabular-nums text-plum" data-testid={`glance-n-${r.id}`}>
                      {r.days}
                    </span>
                    <span className="text-xs tabular-nums text-soft">/{g.total}</span>
                    <span className="min-w-0 flex-1 text-sm text-ink">
                      {r.label}
                      {r.sub && <span className="block truncate text-[11px] text-soft">{r.sub}</span>}
                    </span>
                  </div>
                  {strips && <Strip g={g} fill={(d) => (r.dates.has(d) ? 'rgb(var(--c-rasp))' : undefined)} />}
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
