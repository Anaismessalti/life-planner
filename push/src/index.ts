/**
 * Plan & Bloom · service de rappels (Cloudflare Workers, offre gratuite).
 *
 * L'appli calcule elle-même ses prochains rappels (7 jours) et les envoie ici avec l'abonnement
 * Web Push de l'appareil. Un « Durable Object » par personne garde la liste et programme une alarme
 * pile à l'heure du prochain rappel : la notification part même quand l'appli est fermée.
 *
 * Rien de personnel n'est gardé au-delà de ce qui est nécessaire : la liste des 7 prochains jours,
 * remplacée à chaque envoi, et les adresses d'abonnement des appareils.
 */
import { DurableObject } from 'cloudflare:workers';
import { generateVapidKeys, sendPush, type PushSubscriptionJSON, type VapidKeys } from './webpush';

export interface Env {
  HUB: DurableObjectNamespace<Hub>;
  /** Clé publique (non secrète) du projet Firebase, pour vérifier la connexion de l'utilisatrice. */
  FIREBASE_API_KEY: string;
  ALLOWED_ORIGINS: string;
  VAPID_SUBJECT: string;
  /** Tests en local seulement : autorise un faux service de push sur http://127.0.0.1. */
  DEV?: string;
}

export interface Reminder {
  key: string;
  at: number;
  title: string;
  body: string;
  url?: string;
}
interface StoredSub {
  sub: PushSubscriptionJSON;
  device: string;
  added: number;
}

const MAX_ITEMS = 1500;
const HORIZON = 8 * 86400_000;
/** Un rappel en retard de plus de 30 min (service indisponible) n'est plus envoyé : il serait trompeur. */
const STALE = 30 * 60_000;

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const ok = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' } : {};
}
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

async function sha256(s: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface Auth {
  idToken?: string;
  device?: string;
  secret?: string;
}

/** Qui parle ? Compte Firebase (tous ses appareils partagent les rappels) ou appareil seul. */
async function whoIs(auth: Auth | undefined, env: Env, fetcher: typeof fetch): Promise<{ group: string; secretHash?: string } | null> {
  if (!auth) return null;
  if (auth.idToken) {
    const r = await fetcher(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://anaismessalti.github.io/' },
      body: JSON.stringify({ idToken: auth.idToken }),
    });
    if (!r.ok) return null;
    const d = (await r.json()) as { users?: { localId: string }[] };
    const uid = d.users?.[0]?.localId;
    return uid ? { group: `u:${uid}` } : null;
  }
  if (auth.device && auth.secret && /^[\w-]{8,64}$/.test(auth.device) && auth.secret.length >= 16) {
    return { group: `d:${auth.device}`, secretHash: await sha256(auth.secret) };
  }
  return null;
}

function validSub(s: any, env: Env): s is PushSubscriptionJSON {
  const scheme = env.DEV === '1' ? /^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/ : /^https:\/\//;
  return s && typeof s.endpoint === 'string' && scheme.test(s.endpoint) && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string';
}
function cleanItems(raw: unknown, now: number): Reminder[] {
  if (!Array.isArray(raw)) return [];
  const out: Reminder[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x.key !== 'string' || typeof x.at !== 'number' || typeof x.title !== 'string') continue;
    if (x.at < now - 60_000 || x.at > now + HORIZON || seen.has(x.key)) continue;
    seen.add(x.key);
    out.push({ key: x.key.slice(0, 200), at: x.at, title: x.title.slice(0, 120), body: String(x.body || '').slice(0, 400), url: typeof x.url === 'string' ? x.url.slice(0, 200) : undefined });
    if (out.length >= MAX_ITEMS) break;
  }
  return out.sort((a, b) => a.at - b.at);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);
    try {
      if (req.method === 'GET' && url.pathname === '/vapid') {
        const keys = await env.HUB.get(env.HUB.idFromName('__keys')).vapidPublic();
        return json({ publicKey: keys }, 200, h);
      }
      if (req.method === 'GET' && url.pathname === '/') return json({ ok: true, service: 'Plan & Bloom rappels' }, 200, h);
      if (req.method !== 'POST') return json({ error: 'not found' }, 404, h);
      const body = (await req.json().catch(() => null)) as any;
      const who = await whoIs(body?.auth, env, fetch);
      if (!who) return json({ error: 'auth' }, 401, h);
      const hub = env.HUB.get(env.HUB.idFromName(who.group));
      const vapid = await env.HUB.get(env.HUB.idFromName('__keys')).vapidKeys();
      if (url.pathname === '/sync') {
        const r = await hub.sync({ secretHash: who.secretHash, device: String(body.device || body.auth.device || '').slice(0, 64), sub: validSub(body.sub, env) ? body.sub : undefined, items: body.items, vapid });
        return json(r, r.error ? 403 : 200, h);
      }
      if (url.pathname === '/unsubscribe') return json(await hub.unsubscribe(who.secretHash, String(body.endpoint || '')), 200, h);
      if (url.pathname === '/test') return json(await hub.test(who.secretHash, vapid, String(body.endpoint || '')), 200, h);
      return json({ error: 'not found' }, 404, h);
    } catch (e) {
      return json({ error: String((e as Error)?.message || e) }, 500, h);
    }
  },
} satisfies ExportedHandler<Env>;

export class Hub extends DurableObject<Env> {
  private async keys(): Promise<VapidKeys> {
    let k = await this.ctx.storage.get<VapidKeys>('vapid');
    if (!k) {
      k = await generateVapidKeys();
      await this.ctx.storage.put('vapid', k);
    }
    return k;
  }
  async vapidPublic() {
    return (await this.keys()).publicKey;
  }
  async vapidKeys() {
    return this.keys();
  }

  /** Premier appareil sans compte : son secret est retenu ; ensuite il doit correspondre. */
  private async checkSecret(secretHash?: string) {
    if (!secretHash) return true;
    const known = await this.ctx.storage.get<string>('secret');
    if (!known) {
      await this.ctx.storage.put('secret', secretHash);
      return true;
    }
    return known === secretHash;
  }

  async sync(p: { secretHash?: string; device: string; sub?: PushSubscriptionJSON; items: unknown; vapid: VapidKeys }) {
    if (!(await this.checkSecret(p.secretHash))) return { error: 'secret' };
    await this.ctx.storage.put('vapid', p.vapid);
    const now = Date.now();
    const subs = (await this.ctx.storage.get<Record<string, StoredSub>>('subs')) || {};
    if (p.sub) {
      // Un appareil n'a qu'un abonnement actif : on remplace l'ancien s'il a changé.
      for (const [ep, s] of Object.entries(subs)) if (s.device === p.device && ep !== p.sub.endpoint) delete subs[ep];
      subs[p.sub.endpoint] = { sub: p.sub, device: p.device, added: now };
      await this.ctx.storage.put('subs', subs);
    }
    if (p.items !== undefined) {
      const sent = (await this.ctx.storage.get<Record<string, number>>('sent')) || {};
      const items = cleanItems(p.items, now).filter((x) => !sent[x.key]);
      await this.ctx.storage.put('queue', items);
      await this.schedule(items);
      return { ok: true, devices: Object.keys(subs).length, queued: items.length, next: items[0]?.at ?? null };
    }
    return { ok: true, devices: Object.keys(subs).length };
  }

  async unsubscribe(secretHash: string | undefined, endpoint: string) {
    if (!(await this.checkSecret(secretHash))) return { error: 'secret' };
    const subs = (await this.ctx.storage.get<Record<string, StoredSub>>('subs')) || {};
    delete subs[endpoint];
    await this.ctx.storage.put('subs', subs);
    return { ok: true, devices: Object.keys(subs).length };
  }

  /** Envoie tout de suite une notification de test à cet appareil (ou à tous). */
  async test(secretHash: string | undefined, vapid: VapidKeys, endpoint: string) {
    if (!(await this.checkSecret(secretHash))) return { error: 'secret' };
    await this.ctx.storage.put('vapid', vapid);
    const results = await this.deliver([{ key: `test:${Date.now()}`, at: Date.now(), title: 'Ça marche', body: 'Tes rappels arriveront même appli fermée.' }], endpoint || undefined);
    return { ok: true, results };
  }

  private async schedule(items: Reminder[]) {
    if (items.length) await this.ctx.storage.setAlarm(Math.max(items[0].at, Date.now()));
    else await this.ctx.storage.deleteAlarm();
  }

  private async deliver(items: Reminder[], only?: string) {
    const vapid = await this.keys();
    const subs = (await this.ctx.storage.get<Record<string, StoredSub>>('subs')) || {};
    const results: { device: string; status: number }[] = [];
    let changed = false;
    for (const [ep, s] of Object.entries(subs)) {
      if (only && ep !== only) continue;
      for (const it of items) {
        try {
          const r = await sendPush(s.sub, { title: it.title, body: it.body, tag: it.key, url: it.url }, vapid, this.env.VAPID_SUBJECT);
          results.push({ device: s.device, status: r.status });
          if (r.gone) {
            delete subs[ep];
            changed = true;
            break;
          }
        } catch (e) {
          results.push({ device: s.device, status: 0 });
        }
      }
    }
    if (changed) await this.ctx.storage.put('subs', subs);
    return results;
  }

  async alarm() {
    const now = Date.now();
    const queue = (await this.ctx.storage.get<Reminder[]>('queue')) || [];
    const due = queue.filter((x) => x.at <= now + 5_000);
    const rest = queue.filter((x) => x.at > now + 5_000);
    const fresh = due.filter((x) => x.at >= now - STALE);
    if (fresh.length) await this.deliver(fresh);
    const sent = (await this.ctx.storage.get<Record<string, number>>('sent')) || {};
    for (const x of due) sent[x.key] = x.at;
    for (const [k, at] of Object.entries(sent)) if (at < now - 3 * 86400_000) delete sent[k];
    await this.ctx.storage.put({ queue: rest, sent });
    await this.schedule(rest);
  }
}
