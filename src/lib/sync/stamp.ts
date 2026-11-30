import type { BaseRecord } from '../../db/types';
import { stampElements } from './elements';

const META_FIELDS = new Set(['id', 'createdAt', 'updatedAt', '_ts', '_el']);

/**
 * Horodate les champs modifiés d'un enregistrement (fonction pure, partagée par l'app et l'assistant Telegram).
 * `quiet` : écriture discrète (migration), horodatée juste après la valeur précédente.
 */
export function stampRecord<T extends BaseRecord>(rec: T, fields: string[], t: number, before?: BaseRecord, quiet = false): T {
  const ts = { ...(rec._ts || {}) };
  let el = rec._el;
  for (const f of fields) {
    if (META_FIELDS.has(f)) continue;
    const prev = ts[f] ?? rec.createdAt ?? 0;
    // Horloge d'un autre appareil en avance : on reste toujours après la valeur précédente.
    ts[f] = quiet ? prev + 1 : Math.max(t, prev + 1);
    // Listes à éléments (activités du jour, étapes…) : chaque élément garde son propre horodatage.
    const stamps = stampElements((before as any)?.[f], (rec as any)[f], el?.[f], prev, ts[f]);
    if (stamps) el = { ...(el || {}), [f]: stamps };
  }
  return { ...rec, updatedAt: t, _ts: ts, ...(el ? { _el: el } : {}) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Applique un patch comme `update()` de l'app : seuls les champs réellement modifiés sont horodatés. */
export function patchRecord<T extends BaseRecord>(cur: T, patch: Partial<T>, t: number): { record: T; changed: boolean } {
  const changed = Object.keys(patch).filter((k) => !same((cur as any)[k], (patch as any)[k]));
  if (!changed.length) return { record: cur, changed: false };
  const merged = { ...cur, ...patch } as T;
  for (const k of Object.keys(patch)) if ((patch as any)[k] === undefined) delete (merged as any)[k];
  return { record: stampRecord(merged, changed, t, cur), changed: true };
}

/**
 * Crée l'occurrence réelle d'une série (comme `materialize()` de l'app) : les champs copiés de la série
 * sont « anciens » (horodatés 1), seuls ceux du patch sont récents. Une version déjà cochée ailleurs l'emporte donc toujours.
 */
export function materializeRecord<T extends BaseRecord>(virtual: T & { virtual?: boolean }, patch: Partial<T>, t: number): T {
  const { virtual: _v, createdAt: _c, updatedAt: _u, _ts, _el, ...rest } = virtual as any;
  const data = { ...rest, recurrence: undefined, ...patch };
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  const base = { ...data, createdAt: t, updatedAt: t } as T;
  let rec = stampRecord(base, Object.keys(base), t);
  const fresh = Object.keys(patch);
  const ts = { ...(rec._ts || {}) };
  for (const k of Object.keys(ts)) if (!fresh.includes(k)) ts[k] = Math.min(1, t);
  let el = rec._el;
  if (el) {
    el = { ...el };
    for (const f of Object.keys(el)) {
      if (fresh.includes(f)) continue;
      el[f] = Object.fromEntries(Object.entries(el[f]).map(([k, v]) => [k, Math.sign(v) * Math.min(1, t)]));
    }
  }
  rec = { ...rec, _ts: ts, ...(el ? { _el: el } : {}) };
  return rec;
}
