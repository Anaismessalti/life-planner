// Réglages de l'assistant Telegram. Enregistrés dans les réglages synchronisés (settings/telegram) :
// le serveur de l'assistant les lit dans Firebase, comme le reste de l'agenda.
export interface AssistantPrefs {
  /** Récap du matin activé. */
  recap: boolean;
  /** Heure du récap (HH:mm, heure locale). */
  recapTime: string;
  /** Suspendre tous les messages (récap et rappels). */
  paused: boolean;
  /** Délai par défaut des rappels de rendez-vous (minutes) quand le rendez-vous n'a pas son propre réglage. */
  eventsBefore: number;
  /** Fuseau horaire de l'appareil qui a fait le réglage (ex. Europe/Paris). */
  tz: string;
  /** Adresse du serveur de l'assistant (https://….workers.dev). */
  serverUrl?: string;
}
export const DEFAULT_ASSISTANT_PREFS: AssistantPrefs = { recap: true, recapTime: '08:00', paused: false, eventsBefore: 30, tz: 'Europe/Paris' };
export const assistantPrefsOf = (v: unknown): AssistantPrefs => ({ ...DEFAULT_ASSISTANT_PREFS, ...((v && typeof v === 'object' ? v : {}) as Partial<AssistantPrefs>) });
