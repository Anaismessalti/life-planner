// Appels à l'API Telegram Bot. Le jeton du bot ne quitte jamais le serveur.
export interface TgEnv {
  TELEGRAM_BOT_TOKEN: string;
  /** Tests uniquement : faux serveur Telegram local. */
  TELEGRAM_API?: string;
}

export type Button = { text: string; callback_data: string };

export async function tg<T = any>(e: TgEnv, method: string, body: Record<string, unknown> = {}): Promise<T> {
  if (!e.TELEGRAM_BOT_TOKEN) throw new Error('Jeton du bot manquant (secret TELEGRAM_BOT_TOKEN)');
  const r = await fetch(`${e.TELEGRAM_API || 'https://api.telegram.org'}/bot${e.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const b: any = await r.json().catch(() => ({}));
  if (!b.ok) throw Object.assign(new Error(`Telegram ${method} : ${b.description || r.status}`), { code: Number(b.error_code || r.status) });
  return b.result as T;
}

/** Telegram refuse les messages de plus de 4096 caractères. */
const clip = (t: string) => (t.length > 4000 ? `${t.slice(0, 3990)}\n…` : t);

/** Erreur définitive (message refusé) : inutile de réessayer. 429 = trop de messages, on réessaiera. */
export const permanent = (err: any) => typeof err?.code === 'number' && err.code >= 400 && err.code < 500 && err.code !== 429;

export const sendMessage = (e: TgEnv, chat: number, text: string, buttons?: Button[][]) =>
  tg<{ message_id: number }>(e, 'sendMessage', { chat_id: chat, text: clip(text), ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) });

/** Remplace le texte d'un message déjà envoyé et retire ses boutons. */
export const closeMessage = (e: TgEnv, chat: number, messageId: number, text: string) =>
  tg(e, 'editMessageText', { chat_id: chat, message_id: messageId, text, reply_markup: { inline_keyboard: [] } });

/** Secret du webhook dérivé du jeton du bot : Telegram le renvoie à chaque appel, personne d'autre ne le connaît. */
export async function webhookSecret(token: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`life-planner-webhook:${token}`));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}
