import { CalculationMethod, Coordinates, HighLatitudeRule, Madhab, PrayerTimes } from 'adhan';
import type { ISODate } from '../db/types';

/**
 * Horaires de prière, calculés sur l'appareil (aucun service en ligne : ça marche hors connexion).
 * Calcul astronomique de la bibliothèque Adhan (référence open source, utilisée par de nombreuses applis).
 * En France, les mosquées n'utilisent pas toutes le même angle pour Fajr et Isha : on choisit 12°, 15° ou 18°,
 * et un réglage à la minute près permet de s'aligner exactement sur le calendrier de sa mosquée.
 */
export type PrayerKey = 'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';
export const PRAYERS: { key: PrayerKey; name: string; tracker: string }[] = [
  { key: 'fajr', name: 'Fajr', tracker: 'tr-fajr' },
  { key: 'dhuhr', name: 'Dhuhr', tracker: 'tr-dhuhr' },
  { key: 'asr', name: 'Asr', tracker: 'tr-asr' },
  { key: 'maghrib', name: 'Maghrib', tracker: 'tr-maghrib' },
  { key: 'isha', name: 'Isha', tracker: 'tr-isha' },
];
export const PRAYER_TRACKER_IDS = new Set(PRAYERS.map((p) => p.tracker));

export interface PrayerSettings {
  on: boolean;
  place: string;
  lat: number;
  lng: number;
  /** Angle du soleil sous l'horizon pour Fajr et Isha. */
  angle: 12 | 15 | 18;
  /** Asr : 'shafi' (majorité des écoles) ou 'hanafi' (plus tard). */
  madhab: 'shafi' | 'hanafi';
  /** Décalage en minutes, prière par prière, pour coller au calendrier de sa mosquée. */
  adjust: Partial<Record<PrayerKey, number>>;
}

export const DEFAULT_PRAYER: PrayerSettings = { on: true, place: 'Paris', lat: 48.8566, lng: 2.3522, angle: 12, madhab: 'shafi', adjust: {} };

export const ANGLES: { value: PrayerSettings['angle']; label: string; hint: string }[] = [
  { value: 12, label: '12°', hint: 'Musulmans de France (UOIF)' },
  { value: 15, label: '15°', hint: 'intermédiaire' },
  { value: 18, label: '18°', hint: 'Ligue islamique mondiale' },
];

export function normalizePrayer(raw: unknown): PrayerSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PrayerSettings>;
  const num = (v: unknown, d: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : d);
  const adjust: PrayerSettings['adjust'] = {};
  for (const p of PRAYERS) {
    const v = r.adjust?.[p.key];
    if (typeof v === 'number' && Number.isFinite(v) && v !== 0) adjust[p.key] = Math.max(-30, Math.min(30, Math.round(v)));
  }
  return {
    on: r.on !== false,
    place: typeof r.place === 'string' && r.place.trim() ? r.place.trim() : DEFAULT_PRAYER.place,
    lat: num(r.lat, DEFAULT_PRAYER.lat, -66, 66),
    lng: num(r.lng, DEFAULT_PRAYER.lng, -180, 180),
    angle: r.angle === 15 || r.angle === 18 ? r.angle : 12,
    madhab: r.madhab === 'hanafi' ? 'hanafi' : 'shafi',
    adjust,
  };
}

export interface DayTimes {
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Les heures (dans le fuseau de l'appareil) pour une date donnée. */
export function prayerDates(date: ISODate, s: PrayerSettings) {
  const [y, m, d] = date.split('-').map(Number);
  const params = CalculationMethod.Other();
  params.fajrAngle = s.angle;
  params.ishaAngle = s.angle;
  params.madhab = s.madhab === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  const coords = new Coordinates(s.lat, s.lng);
  // Vrai angle chaque fois qu'il existe. Seulement quand il n'est jamais atteint (18° à Paris en juin, la nuit
  // ne devient pas complètement noire) : milieu de la nuit, la règle la plus courante.
  params.highLatitudeRule = HighLatitudeRule.MiddleOfTheNight;
  params.adjustments = { fajr: 0, sunrise: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0, ...s.adjust };
  return new PrayerTimes(coords, new Date(y, m - 1, d), params);
}

export function prayerTimes(date: ISODate, s: PrayerSettings): DayTimes {
  const t = prayerDates(date, s);
  return { fajr: hhmm(t.fajr), sunrise: hhmm(t.sunrise), dhuhr: hhmm(t.dhuhr), asr: hhmm(t.asr), maghrib: hhmm(t.maghrib), isha: hhmm(t.isha) };
}

/** La prochaine prière à partir de « maintenant » (HH:mm), ou undefined après Isha. */
export function nextPrayer(times: DayTimes, nowHHmm: string): PrayerKey | undefined {
  return PRAYERS.find((p) => times[p.key] > nowHHmm)?.key;
}

/** La prière dont c'est le moment (entre son heure et la suivante ; Fajr s'arrête au lever du soleil). */
export function currentPrayer(times: DayTimes, nowHHmm: string): PrayerKey | undefined {
  if (nowHHmm < times.fajr) return undefined;
  if (nowHHmm < times.sunrise) return 'fajr';
  if (nowHHmm < times.dhuhr) return undefined;
  return [...PRAYERS].reverse().find((p) => times[p.key] <= nowHHmm)?.key;
}
