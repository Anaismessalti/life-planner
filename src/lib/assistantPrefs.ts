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
  /** Alertes Telegram pour les e-mails importants (Gmail). */
  mail: boolean;
  /** Ce qui rend un e-mail important : une adresse, @domaine ou un mot-clé par ligne ; « - » devant pour exclure. */
  mailRules: string[];
  /** Repérer les factures et devis dans Gmail et proposer la tâche correspondante. */
  bills: boolean;
  /** Plan de la semaine à venir, le dimanche soir. */
  weekly: boolean;
  weeklyTime: string;
  /** Point de mi-journée : ce qui reste, créneaux libres, tâches à caser. */
  midday: boolean;
  middayTime: string;
  /** Rendez-vous repérés dans Gmail (Doctolib…) : ajout, annulation, déplacement. */
  appts: boolean;
  /** Expéditeurs ou mots-clés de rendez-vous en plus des plateformes connues (coiffeur, administration…). */
  apptRules: string[];
  /** Bilan du soir sur Telegram (suivis du journal et humeur), sauf si déjà rempli dans l'app. */
  evening: boolean;
  eveningTime: string;
  /** Message Telegram à chaque paiement Apple Pay reçu du Raccourci. */
  payNotify: boolean;
}
export const DEFAULT_ASSISTANT_PREFS: AssistantPrefs = { recap: true, recapTime: '08:00', paused: false, eventsBefore: 30, tz: 'Europe/Paris', mail: false, mailRules: [], bills: true, weekly: true, weeklyTime: '19:00', midday: true, middayTime: '13:00', appts: true, apptRules: [], evening: true, eveningTime: '21:30', payNotify: true };
export const assistantPrefsOf = (v: unknown): AssistantPrefs => ({ ...DEFAULT_ASSISTANT_PREFS, ...((v && typeof v === 'object' ? v : {}) as Partial<AssistantPrefs>) });
