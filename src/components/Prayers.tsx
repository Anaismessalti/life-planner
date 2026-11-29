// Les cinq prières du jour : cocher celles qu'on a faites, voir les horaires (calculés sur l'appareil).
import { CalendarDays, ChevronLeft, ChevronRight, LocateFixed, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { setSetting } from '../db/db';
import type { DayLog, ISODate } from '../db/types';
import { addMonths, capitalize, fmt, fmtMonth, monthEnd, monthOf, monthStart, range } from '../lib/dates';
import { useSetting } from '../lib/hooks';
import { ANGLES, PRAYERS, currentPrayer, nextPrayer, normalizePrayer, prayerTimes, type PrayerKey, type PrayerSettings } from '../lib/prayer';
import { saveLog } from '../pages/Journal';
import { Field, Segmented, Sheet, Toggle, toast } from './ui';

export function usePrayerSettings(): PrayerSettings {
  const raw = useSetting<unknown>('prayer', null);
  return useMemo(() => normalizePrayer(raw), [raw]);
}

const nowHHmm = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Sur « Aujourd'hui » : cinq cercles à toucher, avec l'heure de chaque prière. */
export function PrayerCard({ today, log }: { today: ISODate; log?: DayLog }) {
  const s = usePrayerSettings();
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState(nowHHmm);
  useEffect(() => {
    const i = setInterval(() => setClock(nowHHmm()), 30000);
    return () => clearInterval(i);
  }, []);
  const times = useMemo(() => prayerTimes(today, s), [today, s]);
  if (!s.on) return null;
  const done = new Set((log?.items || []).map((i) => i.trackerId));
  const next = nextPrayer(times, clock);
  const cur = currentPrayer(times, clock);
  const count = PRAYERS.filter((p) => done.has(p.tracker)).length;
  const toggle = (tracker: string) =>
    saveLog(today, (c) => (c.items.some((i) => i.trackerId === tracker) ? { items: c.items.filter((i) => i.trackerId !== tracker) } : { items: [...c.items, { trackerId: tracker }] }));

  return (
    <div className="anim-rise card space-y-3 p-4" data-testid="prayer-card">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="label">Prières {count > 0 && <span className="normal-case tracking-normal text-rasp">· {count}/5</span>}</div>
          {next && (
            <div className="truncate text-sm text-soft" data-testid="prayer-next">
              {PRAYERS.find((p) => p.key === next)!.name} à {times[next]}
            </div>
          )}
        </div>
        <button className="btn-soft shrink-0 px-3 py-1.5 text-xs" onClick={() => setOpen(true)} data-testid="prayer-calendar">
          <CalendarDays size={15} /> Horaires
        </button>
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {PRAYERS.map((p) => {
          const on = done.has(p.tracker);
          const now = cur === p.key && !on;
          return (
            <button
              key={p.key}
              onClick={() => toggle(p.tracker)}
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-2xl px-0.5 py-2 transition active:scale-95 ${on ? 'text-white shadow-soft' : now ? 'bg-blush ring-2 ring-rasp/50' : 'bg-blush/50'}`}
              style={on ? { background: 'linear-gradient(135deg, rgb(var(--c-rasp)), rgb(var(--c-plum)))' } : undefined}
              aria-pressed={on}
              aria-label={`${p.name}, ${times[p.key]}${on ? ', faite' : ''}`}
              data-testid={`prayer-${p.key}`}
            >
              <span className={`max-w-full truncate text-[12px] font-semibold min-[380px]:text-[13px] ${on ? '' : 'text-plum'}`}>{p.name}</span>
              <span className={`text-[11px] tabular-nums ${on ? 'text-white/85' : 'text-soft'}`}>{times[p.key]}</span>
            </button>
          );
        })}
      </div>
      {open && <PrayerSheet onClose={() => setOpen(false)} today={today} />}
    </div>
  );
}

/** Le calendrier du mois et les réglages (ville, angle, Asr, ajustements à la minute). */
export function PrayerSheet({ onClose, today }: { onClose: () => void; today: ISODate }) {
  const s = usePrayerSettings();
  const [month, setMonth] = useState(monthOf(today));
  const [settings, setSettings] = useState(false);
  const days = range(monthStart(month), monthEnd(month));
  const save = (p: Partial<PrayerSettings>) => setSetting('prayer', { ...s, ...p });
  const [place, setPlace] = useState(s.place);
  const locate = () => {
    if (!navigator.geolocation) return toast('Position indisponible sur cet appareil');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Arrondi à environ 1 km : bien assez pour les horaires (moins d'une minute d'écart).
        const r = (v: number) => Math.round(v * 100) / 100;
        save({ lat: r(pos.coords.latitude), lng: r(pos.coords.longitude), place: 'Ma position' });
        setPlace('Ma position');
        toast('Horaires calculés pour ta position');
      },
      () => toast("Position refusée : on garde la ville choisie"),
      { timeout: 10000, maximumAge: 3600000 },
    );
  };
  const adj = (k: PrayerKey, d: number) => save({ adjust: { ...s.adjust, [k]: Math.max(-30, Math.min(30, (s.adjust[k] || 0) + d)) } });

  return (
    <Sheet open onClose={onClose} title="Horaires de prière" wide>
      <div className="space-y-4" data-testid="prayer-sheet">
        <p className="text-sm text-soft">
          {s.place} · Fajr et Isha à {s.angle}° · Asr {s.madhab === 'hanafi' ? 'hanafite' : 'standard'}
        </p>
        <div className="flex items-center justify-between">
          <button className="icon-btn" onClick={() => setMonth(addMonths(month, -1))} aria-label="Mois précédent">
            <ChevronLeft size={20} />
          </button>
          <div className="font-serif text-xl font-semibold text-plum">{capitalize(fmtMonth(month))}</div>
          <button className="icon-btn" onClick={() => setMonth(addMonths(month, 1))} aria-label="Mois suivant">
            <ChevronRight size={20} />
          </button>
        </div>
        <table className="w-full table-fixed text-center text-[12px] tabular-nums" data-testid="prayer-table">
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-soft">
              <th className="w-[15%] py-1 text-left font-medium">Jour</th>
              <th className="font-medium">Fajr</th>
              <th className="font-medium">Lever</th>
              <th className="font-medium">Dhuhr</th>
              <th className="font-medium">Asr</th>
              <th className="font-medium">Magh.</th>
              <th className="font-medium">Isha</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const t = prayerTimes(d, s);
              return (
                <tr key={d} className={d === today ? 'bg-blush font-semibold text-plum' : 'odd:bg-card/60'} data-testid={d === today ? 'prayer-today-row' : undefined}>
                  <td className="rounded-l-lg py-1.5 pl-1 text-left">{fmt(d, 'EEE d')}</td>
                  <td>{t.fajr}</td>
                  <td className="text-soft">{t.sunrise}</td>
                  <td>{t.dhuhr}</td>
                  <td>{t.asr}</td>
                  <td>{t.maghrib}</td>
                  <td className="rounded-r-lg">{t.isha}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <button className="btn-soft w-full" onClick={() => setSettings(!settings)} aria-expanded={settings} data-testid="prayer-settings">
          {settings ? 'Fermer les réglages' : 'Régler (ville, méthode, minutes)'}
        </button>
        {settings && (
          <div className="space-y-4">
            <Field label="Ville">
              <div className="flex gap-2">
                <input className="input" value={place} onChange={(e) => setPlace(e.target.value)} onBlur={() => place.trim() && place !== s.place && save({ place: place.trim() })} />
                <button type="button" className="btn-soft shrink-0" onClick={locate}>
                  <LocateFixed size={16} /> Ma position
                </button>
              </div>
            </Field>
            <p className="-mt-2 text-xs text-soft">Le nom est pour toi ; le calcul suit la position (Paris par défaut). En voyage, touche « Ma position ».</p>
            <Field label="Fajr et Isha" group>
              <Segmented value={String(s.angle) as '12' | '15' | '18'} onChange={(v) => save({ angle: Number(v) as PrayerSettings['angle'] })} options={ANGLES.map((a) => ({ value: String(a.value) as '12' | '15' | '18', label: a.label }))} className="w-full" />
            </Field>
            <p className="-mt-2 text-xs text-soft">{ANGLES.map((a) => `${a.label} : ${a.hint}`).join(' · ')}. Choisis celui de ta mosquée.</p>
            <Field label="Asr" group>
              <Segmented value={s.madhab} onChange={(v) => save({ madhab: v })} options={[{ value: 'shafi', label: 'Standard' }, { value: 'hanafi', label: 'Hanafite' }]} className="w-full" />
            </Field>
            <Field label="Ajuster à ma mosquée (minutes)" group>
              <div className="space-y-1.5">
                {PRAYERS.map((p) => (
                  <div key={p.key} className="flex items-center justify-between rounded-2xl bg-card/70 px-3 py-1.5">
                    <span className="text-sm">{p.name}</span>
                    <span className="flex items-center gap-2">
                      <button type="button" className="icon-btn h-8 w-8" onClick={() => adj(p.key, -1)} aria-label={`${p.name} une minute plus tôt`} data-testid={`adj-${p.key}-minus`}>
                        <Minus size={15} />
                      </button>
                      <span className="w-10 text-center text-sm tabular-nums">{(s.adjust[p.key] || 0) > 0 ? '+' : ''}{s.adjust[p.key] || 0}</span>
                      <button type="button" className="icon-btn h-8 w-8" onClick={() => adj(p.key, 1)} aria-label={`${p.name} une minute plus tard`} data-testid={`adj-${p.key}-plus`}>
                        <Plus size={15} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </Field>
            <Toggle checked={s.on} onChange={(v) => save({ on: v })} label="Afficher les prières sur Aujourd'hui" />
          </div>
        )}
      </div>
    </Sheet>
  );
}
