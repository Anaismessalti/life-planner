// Factures et devis reçus par e-mail : détection et extraction (montant, échéance), sans IA.
// Utilisé par l'assistant Telegram ; le script Gmail applique le même premier filtre (BILL_RE).
import type { Priority } from '../db/types';

/** Premier filtre, sur l'objet et le début du texte. */
export const BILL_SOURCE = String.raw`\b(factures?|devis|avis d'[eé]ch[eé]ance|[eé]ch[eé]ancier|[aà] r[eé]gler|[aà] payer|relance de paiement|rappel de paiement|impay[eé]|invoice|quote|quotation)\b`;
export const BILL_RE = new RegExp(BILL_SOURCE, 'i');

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pad = (n: number) => String(n).padStart(2, '0');

export interface Bill {
  kind: 'facture' | 'devis';
  vendor: string;
  /** Montant tel qu'écrit, normalisé (« 84,20 € »). */
  amount?: string;
  /** Date limite (paiement ou validité du devis), YYYY-MM-DD. */
  due?: string;
  /** Payée automatiquement (prélèvement) : rien à faire sauf vérifier. */
  autoDebit: boolean;
}

function vendorOf(from: string) {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(from || '');
  const name = m?.[1]?.trim();
  if (name && !/^(no-?reply|ne-?pas-?repondre|noreply|facturation|service client)$/i.test(name)) return name;
  const addr = (m?.[2] || from || '').toLowerCase();
  const dom = addr.split('@')[1]?.split('.').slice(-2, -1)[0] || addr;
  return dom.charAt(0).toUpperCase() + dom.slice(1);
}

function amountOf(text: string): string | undefined {
  const re = /(?:€\s?(\d{1,3}(?:[ .  ]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?))|((\d{1,3}(?:[ .  ]\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s?(?:€|eur\b|euros?\b))/gi;
  const found: { v: string; i: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) found.push({ v: (m[1] || m[3]).replace(/[ .  ](?=\d{3}\b)/g, ''), i: m.index });
  if (!found.length) return undefined;
  // Le montant proche de « total », « montant », « à payer » ; sinon le premier.
  const key = /(total|montant|a payer|a regler|ttc|net a payer|somme)/gi;
  const f = fold(text);
  const keys: number[] = [];
  while ((m = key.exec(f))) keys.push(m.index);
  const best = keys.length ? found.reduce((a, b) => (Math.min(...keys.map((k) => Math.abs(b.i - k))) < Math.min(...keys.map((k) => Math.abs(a.i - k))) ? b : a)) : found[0];
  const n = Number(best.v.replace(',', '.'));
  return Number.isFinite(n) ? `${n.toFixed(2).replace('.', ',').replace(',00', '')} €` : undefined;
}

/** Prochaine date valide (une date sans année est la prochaine à venir). */
function mkDate(d: number, m: number, y: number | undefined, today: string): string | undefined {
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const ty = Number(today.slice(0, 4));
  let year = y ? (y < 100 ? 2000 + y : y) : ty;
  let iso = `${year}-${pad(m)}-${pad(d)}`;
  if (!y && iso < today) iso = `${++year}-${pad(m)}-${pad(d)}`;
  return iso;
}

function dueOf(text: string, today: string): string | undefined {
  const f = fold(text);
  const date = String.raw`(\d{1,2})(?:er)?(?:\s*\/\s*|\s*\.\s*|\s*-\s*)(\d{1,2})(?:(?:\s*\/\s*|\s*\.\s*|\s*-\s*)(\d{2,4}))?|(\d{1,2})(?:er)?\s+(${MONTHS.join('|')})\.?(?:\s+(\d{4}))?`;
  const re = new RegExp(String.raw`(avant|au plus tard|echeance|date limite|limite de paiement|payable|a payer|a regler|preleve|prelevement|valable|validite|jusqu'au|jusqu au|due)[^0-9]{0,40}?(?:le\s+)?(?:${date})`, 'gi');
  const m = re.exec(f);
  if (!m) return undefined;
  const g = m.slice(2);
  if (g[0]) return mkDate(Number(g[0]), Number(g[1]), g[2] ? Number(g[2]) : undefined, today);
  return mkDate(Number(g[3]), MONTHS.indexOf(g[4]) + 1, g[5] ? Number(g[5]) : undefined, today);
}

/** Analyse un e-mail ; renvoie null si ce n'est ni une facture ni un devis. */
export function detectBill(from: string, subject: string, body: string, today: string): Bill | null {
  const text = `${subject || ''}\n${body || ''}`;
  if (!BILL_RE.test(text)) return null;
  // Lettres d'information qui parlent de « devis gratuit » : pas une vraie facture.
  const f = fold(text);
  if (/(devis gratuit|demandez (un|votre) devis|demande de devis en ligne)/.test(f)) return null;
  if (/(newsletter|se desabonner|unsubscribe)/.test(f) && !/(votre facture|votre devis|ci-joint)/.test(f)) return null;
  const kind = /\b(devis|quote|quotation)\b/i.test(fold(subject || '')) || (!/factur|invoice/i.test(fold(text)) && /devis|quote/i.test(fold(text))) ? 'devis' : 'facture';
  return {
    kind,
    vendor: vendorOf(from),
    amount: amountOf(text),
    due: dueOf(text, today),
    autoDebit: kind === 'facture' && /(sera preleve|seront preleves|prelevement automatique|sera debite|prelevee? le)/i.test(fold(text)),
  };
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** La tâche proposée dans le planner pour ce document. */
export function billTask(b: Bill, today: string): { title: string; date: string; dueDate?: string; priority: Priority } {
  const amt = b.amount ? ` (${b.amount})` : '';
  if (b.kind === 'devis') {
    return { title: `Répondre au devis ${b.vendor}${amt}`, date: b.due && b.due < addDays(today, 3) ? today : addDays(today, 2), dueDate: b.due, priority: 'should' };
  }
  if (b.autoDebit) return { title: `Vérifier le prélèvement ${b.vendor}${amt}`, date: b.due && b.due >= today ? b.due : addDays(today, 1), dueDate: undefined, priority: 'could' };
  const date = b.due ? (addDays(b.due, -2) > today ? addDays(b.due, -2) : today) : addDays(today, 1);
  return { title: `Payer la facture ${b.vendor}${amt}`, date, dueDate: b.due, priority: b.due && b.due <= addDays(today, 3) ? 'must' : 'should' };
}
