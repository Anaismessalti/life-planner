import { getMeta, onLocalChange, setMeta, uid } from '../db/db';
import { currentIdToken } from './sync/firebase';
import { syncThen } from './sync/engine';
import { getPrefs, planReminders } from './notify';

/**
 * Rappels même appli fermée (Web Push) : l'appli envoie au service « Plan & Bloom rappels »
 * (Cloudflare, gratuit) l'abonnement de cet appareil et la liste de ses rappels des 7 prochains jours.
 * Le service les envoie à l'heure exacte à tous les appareils connectés au même compte.
 */
export const PUSH_URL = 'https://plan-bloom-rappels.anais-messalti-liad.workers.dev';

export const pushUrl = async () => (await getMeta<string>('pushUrl', '')) || PUSH_URL;
export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function b64uToBytes(s: string) {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Identité de l'appareil : compte Firebase si connectée (rappels partagés), sinon appareil seul. */
async function identity() {
  let device = await getMeta<string>('pushDevice', '');
  let secret = await getMeta<string>('pushSecret', '');
  if (!device || !secret) {
    device = uid().replace(/[^\w-]/g, '').slice(0, 32);
    secret = uid() + uid();
    await setMeta('pushDevice', device);
    await setMeta('pushSecret', secret);
  }
  const idToken = await currentIdToken().catch(() => null);
  return { device, auth: idToken ? { idToken } : { device, secret } };
}

async function call(path: string, body: unknown) {
  const base = await pushUrl();
  if (!base) throw new Error('Service de rappels pas encore installé.');
  const r = await fetch(base.replace(/\/$/, '') + path, { method: path === '/vapid' ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, body: path === '/vapid' ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error === 'auth' ? 'Connexion refusée par le service de rappels.' : `Service de rappels : erreur ${r.status}`);
  return data;
}

async function subscription(create: boolean) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) {
    const { publicKey } = await call('/vapid', null);
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
  }
  return sub;
}

let lastSent = '';
let lastAt = 0;
/** Envoie la liste à jour des rappels (et l'abonnement de l'appareil). Ne renvoie rien si rien n'a changé. */
export async function syncPush(force = false) {
  if (!pushSupported() || Notification.permission !== 'granted' || !(await pushUrl())) return null;
  const sub = await subscription(false);
  if (!sub) {
    await setMeta('pushActive', false);
    return null;
  }
  const prefs = await getPrefs();
  const items = await planReminders(new Date(), 7, prefs);
  const sig = JSON.stringify([sub.endpoint, items.map((x) => [x.key, x.at, x.title, x.body])]);
  // Au moins toutes les 6 h, pour que la liste couvre toujours les 7 jours à venir.
  if (!force && sig === lastSent && Date.now() - lastAt < 6 * 3600_000) return null;
  const { device, auth } = await identity();
  const r = await call('/sync', { auth, device, sub: sub.toJSON(), items });
  lastSent = sig;
  lastAt = Date.now();
  await setMeta('pushActive', true);
  return r as { devices: number; queued: number; next: number | null };
}

/** Active les rappels appli fermée sur cet appareil (après l'autorisation des notifications). */
export async function enablePush() {
  await subscription(true);
  return syncPush(true);
}

export async function disablePush() {
  const sub = await subscription(false).catch(() => null);
  if (sub) {
    const { auth } = await identity();
    await call('/unsubscribe', { auth, endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  await setMeta('pushActive', false);
}

export async function testPush() {
  const sub = await subscription(false);
  if (!sub) throw new Error("Cet appareil n'est pas encore abonné.");
  const { auth } = await identity();
  return call('/test', { auth, endpoint: sub.endpoint });
}

export async function pushState(): Promise<'unsupported' | 'unconfigured' | 'off' | 'on'> {
  if (!pushSupported()) return 'unsupported';
  if (!(await pushUrl())) return 'unconfigured';
  const sub = await subscription(false).catch(() => null);
  return sub ? 'on' : 'off';
}

/** Tient la liste à jour : au démarrage, à chaque modification (regroupées) et au retour sur l'appli. */
export function watchPush() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (ms = 4000) => {
    clearTimeout(timer);
    // D'abord récupérer les changements des autres appareils : la liste envoyée vaut pour tous.
    timer = setTimeout(() => syncThen(8000).then(() => syncPush()).catch((e) => console.warn('Rappels', e)), ms);
  };
  // Les changements reçus des autres appareils n'émettent pas d'événement local : vérification régulière
  // (rien n'est envoyé si la liste n'a pas changé).
  setInterval(() => document.visibilityState === 'visible' && syncPush().catch(() => {}), 60_000);
  onLocalChange(() => soon());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && soon(1500));
  soon(2500);
}
