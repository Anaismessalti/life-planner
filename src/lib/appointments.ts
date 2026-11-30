// Rendez-vous reçus par e-mail (Doctolib, Maiia, Planity…) : détection et lecture, sans IA.
// Confirmation → rendez-vous à ajouter ; annulation ou modification → le rendez-vous déjà dans l'agenda est retrouvé.
import type { Task } from '../db/types';

/** Plateformes de prise de rendez-vous reconnues d'office (adresse de l'expéditeur). */
export const APPT_DOMAINS = ['doctolib.fr', 'doctolib.com', 'doctolib.de', 'maiia.com', 'keldoc.com', 'mondocteur.fr', 'planity.com', 'treatwell.fr', 'kiute.com', 'rdv360.com', 'clicrdv.com', 'calendly.com', 'qare.fr', 'livi.fr', 'ameli.fr'];
/** Premier filtre (script Gmail) : objet, expéditeur et début du texte. */
export const APPT_SOURCE = String.raw`(doctolib|maiia|keldoc|planity|treatwell|calendly|rendez-vous|rendez vous|\brdv\b|votre r[eé]servation|r[eé]servation confirm[eé]e|appointment)`;

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MONTH_RE = String.raw`(janv(?:ier)?|f[eé]v(?:rier)?|mars|avr(?:il)?|mai|juin|juil(?:let)?|ao[uû]t?|sept?(?:embre)?|oct(?:obre)?|nov(?:embre)?|d[eé]c(?:embre)?)\.?`;
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pad = (n: number) => String(n).padStart(2, '0');

export interface Appointment {
  action: 'new' | 'cancel' | 'change';
  /** « Dr Marie Martin », « Coiffeur Studio 21 »… */
  who: string;
  date?: string;
  time?: string;
  location?: string;
  /** Modification : l'ancienne date et heure, quand l'e-mail la donne. */
  oldDate?: string;
  oldTime?: string;
}

function monthNum(m: string) {
  const f = fold(m).replace('.', '');
  return MONTHS.findIndex((x) => x.startsWith(f.slice(0, 3)) && (f.length < 4 || x.startsWith(f.slice(0, 4)))) + 1;
}
function mkDate(d: number, m: number, y: number | undefined, today: string): string | undefined {
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  let year = y ? (y < 100 ? 2000 + y : y) : Number(today.slice(0, 4));
  let iso = `${year}-${pad(m)}-${pad(d)}`;
  if (!y && iso < today) iso = `${++year}-${pad(m)}-${pad(d)}`;
  return iso;
}

/** Toutes les dates (avec leur heure si elle suit) dans l'ordre du texte. */
export function findDateTimes(text: string, today: string): { date: string; time?: string; index: number }[] {
  const out: { date: string; time?: string; index: number }[] = [];
  const re = new RegExp(String.raw`(\d{1,2})(?:er)?\s+${MONTH_RE}(?:\s+(\d{4}))?|(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const date = m[1] ? mkDate(Number(m[1]), monthNum(m[2]), m[3] ? Number(m[3]) : undefined, today) : mkDate(Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : undefined, today);
    if (!date) continue;
    const after = text.slice(re.lastIndex, re.lastIndex + 30);
    const t = /^[\s,]*(?:à|a|de|dès|-|–)?\s*(\d{1,2})\s*(?:h|:|H)\s*(\d{2})?(?!\d)/.exec(after);
    const time = t && Number(t[1]) < 24 ? `${pad(Number(t[1]))}:${pad(Number(t[2] || 0))}` : undefined;
    out.push({ date, time, index: m.index });
  }
  return out;
}

function whoOf(text: string, from: string): string {
  // « avec Dr Marie Martin », « avec le Docteur Martin », « chez Studio 21 »
  const m =
    /(?:avec|aupr[eè]s d[eue]|chez)\s+((?:le |la )?(?:Dr\.?|Docteur|Pr\.?|Professeur|Me|Ma[iî]tre|M\.|Mme|Madame|Monsieur)\s+[A-ZÀ-Ý][\wÀ-ÿ'’-]+(?:\s+[A-ZÀ-Ý][\wÀ-ÿ'’-]+){0,2})/.exec(text) ||
    /\b((?:Dr\.?|Docteur|Pr\.?|Me|Mme|M\.)\s+[A-ZÀ-Ý][\wÀ-ÿ'’-]+(?:\s+[A-ZÀ-Ý][\wÀ-ÿ'’-]+){0,2})/.exec(text) ||
    /(?:avec|chez)\s+([A-ZÀ-Ý][\wÀ-ÿ'’&-]+(?:\s+[A-ZÀ-Ý0-9][\wÀ-ÿ'’&-]+){0,3})/.exec(text);
  if (m) return m[1].replace(/^(le|la)\s+/i, '').replace(/^Docteur\s+/i, 'Dr ').replace(/^Dr\.\s*/i, 'Dr ').trim();
  const fm = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(from || '');
  const name = fm?.[1]?.trim();
  if (name && !/^(no-?reply|ne-?pas-?repondre|noreply)$/i.test(name)) return name;
  const dom = (fm?.[2] || from || '').toLowerCase().split('@')[1]?.split('.').slice(-2, -1)[0] || 'rendez-vous';
  return dom.charAt(0).toUpperCase() + dom.slice(1);
}

function locationOf(text: string): string | undefined {
  const label = /(?:adresse|lieu|o[uù])\s*:?\s*\n?\s*([^\n]{6,90})/i.exec(text);
  if (label && /\d/.test(label[1])) return label[1].replace(/\s+/g, ' ').trim().replace(/[.;]$/, '');
  const street = /\b\d{1,4}\s?(?:bis|ter)?,?\s+(?:rue|avenue|av\.|boulevard|bd|place|chemin|all[ée]e|quai|impasse|route|cours|square|passage)\s+[^\n,.]{2,50}(?:,?\s*\d{5}\s+[A-ZÀ-Ý][\wÀ-ÿ' -]{1,30})?/i.exec(text);
  return street ? street[0].replace(/\s+/g, ' ').trim() : undefined;
}

const hit = (rule: string, address: string, hay: string) => {
  const r = fold(rule.trim());
  if (!r || /^[-!]/.test(r)) return false;
  if (r.startsWith('@')) return address.endsWith(r);
  if (/^[^\s@]+@[^\s@]+$/.test(r)) return address === r;
  return hay.includes(r);
};

/** Analyse un e-mail ; renvoie null si ce n'est pas un rendez-vous. `rules` : expéditeurs et mots-clés ajoutés dans les réglages. */
export function detectAppointment(from: string, subject: string, body: string, today: string, rules: string[] = []): Appointment | null {
  const address = (/<([^>]+)>/.exec(from || '')?.[1] || from || '').trim().toLowerCase();
  const text = `${subject || ''}\n${body || ''}`;
  const f = fold(text);
  const known = APPT_DOMAINS.some((d) => address.endsWith(`@${d}`) || address.endsWith(`.${d}`)) || rules.some((r) => hit(r, address, fold(`${from} ${text}`)));
  const phrase = /(confirmation de (votre )?(rendez-vous|rdv|reservation)|votre (rendez-vous|rdv)\b|(rendez-vous|rdv|reservation) (est |a ete )?(confirme|annule|modifie|deplace|reporte)|rappel de (votre )?(rendez-vous|rdv)|annulation de (votre )?(rendez-vous|rdv|reservation)|modification de (votre )?(rendez-vous|rdv|reservation)|nouvel horaire)/.test(f);
  if (!known && !phrase) return null;
  // Lettres d'information, prises de rendez-vous à faire : pas un vrai rendez-vous.
  if (/(prenez rendez-vous|prendre rendez-vous en ligne|se desabonner|unsubscribe)/.test(f) && !phrase) return null;
  const dates = findDateTimes(text, today).filter((d) => d.date >= today || /annul/.test(f));
  if (!dates.length) return null;
  const action: Appointment['action'] = /\bannul/.test(f) ? 'cancel' : /(modifi|deplace|reporte|nouvel horaire|nouvelle date|a change)/.test(f) ? 'change' : 'new';
  let main = dates[0];
  let old: (typeof dates)[number] | undefined;
  if (action === 'change' && dates.length > 1) {
    // La nouvelle date suit « nouveau », « désormais », « déplacé au »… ; sinon c'est la dernière citée.
    const kw = /(nouve(au|lle|l)|desormais|deplace au|reporte au|aura lieu le|a la place)/g;
    let k: RegExpExecArray | null;
    let after = -1;
    while ((k = kw.exec(f))) after = k.index;
    main = (after >= 0 && dates.find((d) => d.index > after)) || dates[dates.length - 1];
    old = dates.find((d) => d !== main);
  }
  return { action, who: whoOf(text, from), date: main.date, time: main.time, location: action === 'cancel' ? undefined : locationOf(text), oldDate: old?.date, oldTime: old?.time };
}

/** Retrouve dans l'agenda le rendez-vous concerné par une annulation ou une modification. */
export function findEvent(events: Task[], a: Appointment): Task | undefined {
  const words = fold(a.who)
    .split(/[\s'’-]+/)
    .filter((w) => w.length > 2 && !['dr', 'docteur', 'mme', 'madame', 'monsieur'].includes(w));
  const live = events.filter((t) => t.kind === 'event' && !t.deleted && !t.outcome && t.date);
  const named = live.filter((t) => words.some((w) => fold(`${t.title} ${t.location || ''} ${t.description || ''}`).includes(w)));
  const at = (d?: string, time?: string) => (t: Task) => t.date === d && (!time || !t.time || t.time === time);
  const targetDate = a.action === 'change' ? a.oldDate : a.date;
  const targetTime = a.action === 'change' ? a.oldTime : a.time;
  return (
    named.find(at(targetDate, targetTime)) ||
    (targetDate ? live.find(at(targetDate, targetTime) as (t: Task) => boolean) && live.filter(at(targetDate, targetTime)).length === 1 ? live.find(at(targetDate, targetTime)) : undefined : undefined) ||
    (a.action === 'change' ? named.sort((x, y) => x.date!.localeCompare(y.date!))[0] : undefined)
  );
}

/** Déjà dans l'agenda (même jour, même heure, même personne) ? */
export function alreadyIn(events: Task[], a: Appointment): boolean {
  const words = fold(a.who).split(/[\s'’-]+/).filter((w) => w.length > 2 && w !== 'docteur');
  return events.some((t) => t.kind === 'event' && !t.deleted && t.date === a.date && (!a.time || t.time === a.time) && (words.some((w) => fold(t.title).includes(w)) || !!a.time));
}

export const apptTitle = (a: Appointment) => (/^(dr|pr|me|mme|m\.)\s/i.test(a.who) ? `RDV ${a.who}` : a.who);
