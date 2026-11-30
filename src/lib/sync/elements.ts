/**
 * Listes « à éléments » (activités d'une journée, états du jour, étapes d'un projet, versements d'épargne,
 * sous-tâches…) : chaque élément a sa propre clé et son propre horodatage, rangés dans `_el[champ][clé]`.
 *   • valeur > 0 : l'élément est présent, modifié pour la dernière fois à cet instant ;
 *   • valeur < 0 : l'élément a été retiré à cet instant (pierre tombale).
 * Ainsi, si l'iPhone coche « Café » et que le Mac coche « Ciné » sur la même journée hors ligne,
 * les deux restent. Un élément retiré d'un côté ne revient pas, sauf s'il a été remis plus tard.
 */
export type ElementStamps = Record<string, number>;

export function elementKey(v: unknown): string | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const k = o.id ?? o.trackerId;
  return typeof k === 'string' && k ? k : undefined;
}

/** Vrai si la valeur est une liste (ou vide/absente) dont chaque élément a une clé unique. */
export function isKeyedList(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (!Array.isArray(v)) return false;
  const seen = new Set<string>();
  for (const e of v) {
    const k = elementKey(e);
    if (!k || seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}
const hasItems = (v: unknown) => Array.isArray(v) && v.length > 0;
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Horodatages des éléments après une écriture locale du champ.
 * `prevFieldTs` sert aux éléments anciens qui n'ont encore aucun horodatage propre.
 * Renvoie undefined si le champ n'est pas une liste à éléments.
 */
export function stampElements(prev: unknown, next: unknown, old: ElementStamps | undefined, prevFieldTs: number, t: number): ElementStamps | undefined {
  if (!isKeyedList(prev) || !isKeyedList(next)) return undefined;
  if (!old && !hasItems(prev) && !hasItems(next)) return undefined;
  const out: ElementStamps = { ...(old || {}) };
  const before = new Map(asList(prev).map((e) => [elementKey(e)!, e]));
  const after = new Map(asList(next).map((e) => [elementKey(e)!, e]));
  for (const [k, e] of after) {
    const p = before.get(k);
    if (p === undefined || !same(p, e)) out[k] = Math.max(t, Math.abs(out[k] ?? 0) + 1);
    else if (!(out[k] > 0)) out[k] = Math.max(prevFieldTs, 1);
  }
  for (const k of before.keys()) if (!after.has(k)) out[k] = -Math.max(t, Math.abs(out[k] ?? 0) + 1);
  return out;
}

/** Élément par élément : le plus récent gagne, un retrait plus récent qu'un ajout l'emporte. */
export function mergeElements(
  lv: unknown,
  rv: unknown,
  lel: ElementStamps | undefined,
  rel: ElementStamps | undefined,
  lt: number,
  rt: number,
  tieRemote: boolean,
): { value: unknown[]; stamps: ElementStamps } {
  const L = new Map(asList(lv).map((e) => [elementKey(e)!, e]));
  const R = new Map(asList(rv).map((e) => [elementKey(e)!, e]));
  // Un élément présent sans horodatage propre (donnée ancienne) prend l'horodatage du champ.
  const stampOf = (els: ElementStamps | undefined, m: Map<string, unknown>, k: string, fieldTs: number) => {
    const s = els?.[k];
    if (s !== undefined && (s < 0 ? !m.has(k) : true)) return s;
    return m.has(k) ? Math.max(fieldTs, 1) : undefined;
  };
  const keys = [...new Set([...L.keys(), ...R.keys(), ...Object.keys(lel || {}), ...Object.keys(rel || {})])].sort();
  const stamps: ElementStamps = {};
  const winners = new Map<string, unknown>();
  for (const k of keys) {
    const ls = stampOf(lel, L, k, lt);
    const rs = stampOf(rel, R, k, rt);
    let fromRemote: boolean;
    if (ls === undefined) fromRemote = true;
    else if (rs === undefined) fromRemote = false;
    else if (Math.abs(rs) !== Math.abs(ls)) fromRemote = Math.abs(rs) > Math.abs(ls);
    else if ((rs < 0) !== (ls < 0)) fromRemote = rs < 0; // à égalité, le retrait gagne : convergence garantie
    else fromRemote = tieRemote;
    const s = (fromRemote ? rs : ls)!;
    stamps[k] = s;
    if (s > 0) {
      const v = fromRemote ? (R.has(k) ? R.get(k) : L.get(k)) : L.has(k) ? L.get(k) : R.get(k);
      if (v !== undefined) winners.set(k, v);
    }
  }
  // Ordre : celui de la liste la plus récente, puis les éléments venus de l'autre côté.
  const first = rt > lt || (rt === lt && tieRemote) ? R : L;
  const second = first === R ? L : R;
  const value: unknown[] = [];
  for (const k of [...first.keys(), ...second.keys()]) {
    if (winners.has(k)) {
      value.push(winners.get(k));
      winners.delete(k);
    }
  }
  return { value, stamps };
}
