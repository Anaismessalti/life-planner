// Heure locale de l'utilisatrice (le serveur tourne en UTC).
const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    fmts.set(tz, f);
  }
  return f;
}

/** Date (YYYY-MM-DD) et minute de la journée à l'instant `ms`, dans le fuseau `tz`. */
export function localNow(ms: number, tz: string): { date: string; min: number } {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/** Nombre de jours depuis 1970 d'une date ISO (sans fuseau). */
export const dayNum = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
export const fromDayNum = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);
export const isoAdd = (d: string, n: number) => fromDayNum(dayNum(d) + n);
/** Minute « locale absolue » : jours × 1440 + minute du jour. Permet de comparer des heures sur plusieurs jours. */
export const absMin = (date: string, min: number) => dayNum(date) * 1440 + min;
export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};
const pad = (n: number) => String(n).padStart(2, '0');
export const toHHmm = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
/** « 11 h », « 20 h 30 » */
export function frTime(hhmm: string) {
  const m = toMin(hhmm);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h} h ${pad(mm)}` : `${h} h`;
}
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export function frDay(d: string, today: string) {
  const diff = dayNum(d) - dayNum(today);
  if (diff === 0) return "aujourd'hui";
  if (diff === 1) return 'demain';
  const dt = new Date(dayNum(d) * 864e5);
  return `${DAYS[dt.getUTCDay()]} ${dayOf(dt)} ${MONTHS[dt.getUTCMonth()]}`;
}
/** « lundi 7 décembre » */
export function frDate(d: string) {
  const dt = new Date(dayNum(d) * 864e5);
  return `${DAYS[dt.getUTCDay()]} ${dayOf(dt)} ${MONTHS[dt.getUTCMonth()]}`;
}
function dayOf(dt: Date) {
  return dt.getUTCDate() === 1 ? '1er' : String(dt.getUTCDate());
}
/** « demain », « le mardi 15 décembre » : à placer après « avant », « jusqu'à »… */
export function leDay(d: string, today: string) {
  const s = frDay(d, today);
  return s === "aujourd'hui" || s === 'demain' ? s : `le ${s}`;
}
