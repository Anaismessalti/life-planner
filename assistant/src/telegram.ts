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
  if (!b.ok) throw new Error(`Telegram ${method} : ${b.description || r.status}`);
  return b.result as T;
}

export const sendMessage = (e: TgEnv, chat: number, text: string, buttons?: Button[][]) =>
  tg<{ message_id: number }>(e, 'sendMessage', { chat_id: chat, text, ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) });

/** Remplace le texte d'un message déjà envoyé et retire ses boutons. */
export const closeMessage = (e: TgEnv, chat: number, messageId: number, text: string) =>
  tg(e, 'editMessageText', { chat_id: chat, message_id: messageId, text, reply_markup: { inline_keyboard: [] } });

/** Secret du webhook dérivé du jeton du bot : Telegram le renvoie à chaque appel, personne d'autre ne le connaît. */
export async function webhookSecret(token: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`life-planner-webhook:${token}`));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}
