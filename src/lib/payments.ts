// Paiements Apple Pay envoyés par un Raccourci iPhone (automatisation « Transaction ») : montant, marchand, catégorie.

/** « 12,50 € », « €1,234.56 », « 12.5 », 12.5 → 12.5 ; null si illisible. */
export function parseAmount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  if (typeof v !== 'string') return null;
  let s = v.replace(/[^\d,.\-]/g, '');
  if (!s) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Math.abs(Number(s));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

const RULES: [RegExp, string][] = [
  [/(monoprix|carrefour|franprix|auchan|leclerc|lidl|intermarch|casino|picard|naturalia|biocoop|super ?u|aldi|g20|spar|grand frais|march[eé]|boulang|primeur)/i, 'bc-courses'],
  [/(restau|brasserie|caf[eé]|bistro|pizza|sushi|burger|mcdo|mcdonald|kfc|starbucks|deliveroo|uber ?eats|just ?eat|boulangerie|traiteur|kebab|bar\b)/i, 'bc-restaurants'],
  [/(sncf|ratp|uber(?! ?eats)|bolt|heetch|blablacar|navigo|total|esso|shell|bp\b|station|parking|taxi|velib|lime|trainline|air france|easyjet|ryanair)/i, 'bc-transports'],
  [/(pharma|m[eé]decin|docteur|dentiste|kin[eé]|optic|laborato|doctolib)/i, 'bc-sante'],
  [/(zara|h&m|uniqlo|sephora|fnac|amazon|decathlon|ikea|primark|mango|darty|apple store|nocib[eé]|galeries|printemps|vinted)/i, 'bc-shopping'],
  [/(cin[eé]ma|ugc|path[eé]|mk2|th[eé][aâ]tre|concert|mus[eé]e|fnac spectacles|ticketmaster|boite|club)/i, 'bc-sorties'],
  [/(netflix|spotify|deezer|disney|canal|apple\.com|icloud|prime video|youtube)/i, 'bc-abonnements'],
  [/(hotel|h[oô]tel|airbnb|booking)/i, 'bc-voyages'],
];

export function guessCategory(merchant: string, known: { id: string; name: string }[] = []): string {
  for (const [re, id] of RULES) if (re.test(merchant) && (!known.length || known.some((c) => c.id === id))) return id;
  return known.some((c) => c.id === 'bc-autres') || !known.length ? 'bc-autres' : known[0]?.id;
}

/** Identifiant stable : le même paiement envoyé deux fois (Raccourci relancé) ne crée pas de doublon. */
export function payId(merchant: string, amount: number, at: number) {
  let h = 0;
  for (const c of `${merchant}|${amount}|${Math.floor(at / 120000)}`) h = (h * 31 + c.charCodeAt(0)) | 0;
  return `pay-${(h >>> 0).toString(36)}`;
}

export const eur = (n: number) => `${n.toFixed(2).replace('.', ',').replace(',00', '')} €`;
