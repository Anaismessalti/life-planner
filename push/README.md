# Service de rappels (Plan & Bloom)

Petit Worker Cloudflare (offre gratuite) qui envoie les notifications **même quand l'appli est fermée** (Web Push, iOS 16.4+ pour une appli ajoutée à l'écran d'accueil).

- L'appli calcule ses rappels des 7 prochains jours (`src/lib/notify.ts` → `planReminders`) et les envoie avec l'abonnement de l'appareil (`src/lib/push.ts`).
- Un Durable Object par compte garde la liste et programme une alarme à l'heure exacte du prochain rappel.
- Clés VAPID créées automatiquement au premier appel, gardées dans le Durable Object.
- Identification : jeton Firebase (tous les appareils du compte) ou, sans compte, appareil + secret.

Mise en ligne : automatique par GitHub Actions (`.github/workflows/rappels.yml`) dès que les secrets `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID` existent.

Tests : `npm test` (chiffrement et signature) ; `npx wrangler dev --port 8787 --var DEV:1` puis `node test/e2e-worker.mjs` ; de bout en bout avec l'appli : `e2e/push.mjs` à la racine.
