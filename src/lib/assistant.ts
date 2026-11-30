// Côté app : dialogue avec le serveur de l'assistant Telegram.
import { getMeta } from '../db/db';

export interface AssistantStatus {
  linked: boolean;
  chatName?: string | null;
  bot?: string | null;
  lastTick?: number | null;
  lastError?: string | null;
}

export const cleanUrl = (u: string) => u.trim().replace(/\/+$/, '').replace(/^(?!https?:\/\/)/, 'https://');

async function tokens() {
  if (!(await getMeta('firebaseConfig', null))) return null;
  const fb = await import('./sync/firebase');
  return fb.authTokens();
}

export async function callAssistant<T = any>(serverUrl: string | undefined, path: 'link' | 'status' | 'test' | 'unlink' | 'mailkey' | 'paykey', withRefresh = false): Promise<T> {
  if (!serverUrl) throw new Error("Renseigne d'abord l'adresse de ton assistant.");
  const t = await tokens();
  if (!t) throw new Error('Connecte-toi d’abord à la synchronisation (carte ci-dessus).');
  let r: Response;
  try {
    r = await fetch(`${cleanUrl(serverUrl)}/api/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken: t.idToken, ...(withRefresh ? { refreshToken: t.refreshToken } : {}) }),
    });
  } catch {
    throw new Error("L'assistant ne répond pas : vérifie son adresse et ta connexion.");
  }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || `Erreur ${r.status}`);
  return b as T;
}
