// Client REST minimal pour Firestore et l'authentification Firebase (le SDK web ne tourne pas dans un Worker).
// L'assistant agit avec le compte Firebase d'Anaïs : les règles de sécurité existantes s'appliquent telles quelles.

export interface FbEnv {
  FIREBASE_API_KEY: string;
  FIREBASE_PROJECT_ID: string;
  /** Tests uniquement : émulateurs Firebase locaux (ex. « 127.0.0.1 »). */
  FIREBASE_EMULATOR_HOST?: string;
}

type Value =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { referenceValue: string }
  | { arrayValue: { values?: Value[] } }
  | { mapValue: { fields?: Record<string, Value> } };

export function toValue(v: unknown): Value {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.filter((x) => x !== undefined).map(toValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v as Record<string, unknown>) } };
  return { stringValue: String(v) };
}
export function toFields(o: Record<string, unknown>): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = toValue(v);
  return out;
}
export function fromValue(v: any): unknown {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('referenceValue' in v) return v.referenceValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
}
export function fromFields(f: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) out[k] = fromValue(v);
  return out;
}

// Même origine que l'app : fonctionne aussi si la clé Firebase est limitée au site GitHub Pages.
const REFERER = { referer: 'https://anaismessalti.github.io/life-planner/' };
const authBase = (e: FbEnv) => (e.FIREBASE_EMULATOR_HOST ? `http://${e.FIREBASE_EMULATOR_HOST}:9099/` : 'https://');
const fsBase = (e: FbEnv) => (e.FIREBASE_EMULATOR_HOST ? `http://${e.FIREBASE_EMULATOR_HOST}:8080/v1/` : 'https://firestore.googleapis.com/v1/');

async function json(r: Response) {
  const text = await r.text();
  let body: any;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!r.ok) {
    const msg = [body?.error?.status, body?.error?.message].filter(Boolean).join(' ') || text.slice(0, 200);
    const err = new Error(`${r.status} ${msg}`) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return body;
}

/** Vérifie un jeton de connexion envoyé par l'app et renvoie l'identifiant du compte. */
export async function lookupUser(e: FbEnv, idToken: string): Promise<{ uid: string; email?: string }> {
  const r = await fetch(`${authBase(e)}identitytoolkit.googleapis.com/v1/accounts:lookup?key=${e.FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...REFERER },
    body: JSON.stringify({ idToken }),
  });
  const b = await json(r);
  const u = b.users?.[0];
  if (!u?.localId) throw new Error('Compte introuvable');
  return { uid: u.localId, email: u.email };
}

/** Échange le jeton de rafraîchissement contre un jeton d'accès d'une heure. */
export async function refreshIdToken(e: FbEnv, refreshToken: string): Promise<{ idToken: string; refreshToken: string; expiresAt: number; uid: string }> {
  const r = await fetch(`${authBase(e)}securetoken.googleapis.com/v1/token?key=${e.FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...REFERER },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
  });
  const b = await json(r);
  return { idToken: b.id_token, refreshToken: b.refresh_token || refreshToken, expiresAt: Date.now() + (Number(b.expires_in) || 3600) * 1000, uid: b.user_id };
}

export interface RemoteDoc {
  name: string;
  table: string;
  record: any;
  updateTime: string;
}

const PAGE = 300;

/** Le document a changé entre la lecture et l'écriture (ou existe déjà) : on peut relire et réessayer. */
export const conflict = (err: any) =>
  err?.status === 409 || err?.status === 412 || (err?.status === 400 && /FAILED_PRECONDITION|ALREADY_EXISTS|precondition/i.test(String(err?.message)));

export class Firestore {
  constructor(
    private e: FbEnv,
    private uid: string,
    private token: () => Promise<string>,
  ) {}
  private get root() {
    return `projects/${this.e.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
  }
  docName(table: string, id: string) {
    return `${this.root}/users/${this.uid}/records/${table}__${id}`;
  }
  private async call(path: string, init: RequestInit = {}) {
    const r = await fetch(`${fsBase(this.e)}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...REFERER, authorization: `Bearer ${await this.token()}`, ...(init.headers || {}) },
    });
    return json(r);
  }

  /**
   * Une page (300 max) de documents modifiés après `from` (ISO), triés par heure du serveur puis par nom.
   * Seuls la table et l'horodatage sont lus (pas les photos du journal) : le contenu des tables utiles est récupéré ensuite.
   * `after` : le dernier document de la page précédente, pour continuer là où on s'était arrêté.
   */
  async changesPage(from: string, after?: { srv: string; name: string }): Promise<{ docs: { name: string; table: string; srv: string }[]; more: boolean }> {
    const q: any = {
      select: { fields: [{ fieldPath: 'table' }, { fieldPath: 'srv' }] },
      from: [{ collectionId: 'records' }],
      where: { fieldFilter: { field: { fieldPath: 'srv' }, op: 'GREATER_THAN', value: { timestampValue: from } } },
      orderBy: [
        { field: { fieldPath: 'srv' }, direction: 'ASCENDING' },
        { field: { fieldPath: '__name__' }, direction: 'ASCENDING' },
      ],
      limit: PAGE,
    };
    if (after) q.startAt = { values: [{ timestampValue: after.srv }, { referenceValue: after.name }], before: false };
    const res: any[] = await this.call(`${this.root}/users/${this.uid}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: q }) });
    const docs = res
      .filter((x) => x.document)
      .map((x) => ({ name: x.document.name as string, table: x.document.fields?.table?.stringValue as string, srv: (x.document.fields?.srv?.timestampValue as string) || from }));
    return { docs, more: docs.length === PAGE };
  }

  async batchGet(names: string[]): Promise<RemoteDoc[]> {
    const out: RemoteDoc[] = [];
    for (let i = 0; i < names.length; i += 100) {
      const res: any[] = await this.call(`${this.root}:batchGet`, { method: 'POST', body: JSON.stringify({ documents: names.slice(i, i + 100) }) });
      for (const x of res) if (x.found) out.push(this.parse(x.found));
    }
    return out;
  }

  private parse(d: any): RemoteDoc {
    const f = fromFields(d.fields || {});
    return { name: d.name, table: f.table as string, record: f.record, updateTime: d.updateTime };
  }

  async get(table: string, id: string): Promise<RemoteDoc | null> {
    try {
      return this.parse(await this.call(this.docName(table, id)));
    } catch (err: any) {
      if (err.status === 404) return null;
      throw err;
    }
  }

  /**
   * Écrit un enregistrement exactement comme l'app (table, record, srv = heure du serveur).
   * `prev` : la version lue juste avant ; l'écriture échoue si le document a changé entre-temps (on relit alors).
   */
  async put(table: string, record: any, prev: RemoteDoc | null) {
    const name = this.docName(table, record.id);
    const write = {
      update: { name, fields: toFields({ table, record: JSON.parse(JSON.stringify(record)) }) },
      updateTransforms: [{ fieldPath: 'srv', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: prev ? { updateTime: prev.updateTime } : { exists: false },
    };
    await this.call(`${this.root}:commit`, { method: 'POST', body: JSON.stringify({ writes: [write] }) });
  }
}
