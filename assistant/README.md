# Assistant Telegram du Life Planner

Un petit serveur gratuit (Cloudflare Workers) qui t'écrit sur Telegram à partir de ce que tu saisis dans le planner :

- **le récap du matin**, à l'heure choisie : « Aujourd'hui, tu as kiné à 11 h et un dîner à 20 h. Ta priorité : rappeler la mutuelle. » ;
- **un rappel avant chaque rendez-vous** (délai par défaut dans les Paramètres, ou celui du rendez-vous). Un rendez-vous décalé est rappelé à sa nouvelle heure ; annulé ou supprimé, il n'est plus rappelé ;
- **un rappel pour les tâches qui ont une heure et un « Rappel »** (ou « à faire absolument » à leur heure), avec les boutons **Fait**, **Dans 1 h** et **Demain**, qui modifient la même tâche dans le planner. Une tâche déjà cochée n'est pas relancée, et si tu la coches dans l'app après le rappel, les boutons disparaissent du message.

- **le plan de la semaine**, le dimanche soir : chaque jour, tes échéances, tes jours les plus légers, et jusqu'à 3 tâches « Plus tard » proposées sur ces jours, planifiées en un bouton (aussi à la demande avec `/semaine`) ;
- **le point de mi-journée** : ce qu'il te reste, et si ta journée est légère, des tâches à ajouter en un bouton ;
- **les factures et devis** reçus dans Gmail : montant et date limite repérés, et la tâche proposée (« Payer la facture EDF (84,20 €) » deux jours avant l'échéance, « Répondre au devis… ») ajoutée au planner en un bouton ;
- **les e-mails importants** (facultatif) : tu listes dans les Paramètres les expéditeurs, domaines ou mots-clés qui comptent ; un petit script installé dans ton Gmail te prévient sur Telegram, avec « Ouvrir dans Gmail » et « Plus jamais de cet expéditeur ».

Il fonctionne même iPhone verrouillé et app fermée : il lit chaque minute ta synchronisation Firebase (celle que l'app utilise déjà).

## Comment ça marche

```
Life Planner (iPhone, iPad, Mac) ──synchro──▶ Firebase (ton projet) ◀── lecture chaque minute ── Assistant (Cloudflare) ──▶ Telegram
                                                    ▲                                                    │
                                                    └──────── « Fait », « Dans 1 h », « Demain » ◀───────┘
```

- **Rien ne change dans l'app** : tu continues à tout saisir dans le planner, qui reste utilisable hors ligne. L'assistant écrit dans Firebase exactement comme un de tes appareils (fusion champ par champ), donc un appui sur « Fait » ne peut rien écraser.
- **Associé à toi seule** : le jeton du bot reste sur le serveur (secret Cloudflare). L'assistant n'accepte qu'un compte Life Planner (le premier qui se connecte) et qu'un compte Telegram (celui qui touche « Démarrer » avec le lien à usage unique généré dans l'app). Tous les autres messages sont ignorés.
- **Gratuit** : un Worker et un Durable Object sur l'offre gratuite de Cloudflare, un déclencheur chaque minute, et environ 1 500 lectures Firestore par jour (offre gratuite : 50 000).

## Installation (une seule fois, environ 15 minutes)

### 1. Créer ton bot dans Telegram

1. Dans Telegram, ouvre **@BotFather** et envoie `/newbot`.
2. Donne-lui un nom (ex. « Mon Planner »), puis un identifiant qui finit par `bot` (ex. `AnaisPlannerBot`).
3. BotFather te répond avec un **jeton** du type `123456789:AA…`. Garde-le pour l'étape 3, ne le partage avec personne.

### 2. Créer ton compte Cloudflare (gratuit)

1. Inscris-toi sur https://dash.cloudflare.com/sign-up.
2. Ouvre **Workers & Pages** une première fois : Cloudflare te propose de choisir ton sous-domaine `….workers.dev`. Accepte-le.
3. Note ton **Account ID** (colonne de droite de la page Workers & Pages, ou dans l'adresse de la page : `dash.cloudflare.com/<Account ID>/…`).
4. Va dans **Mon profil → API Tokens → Create Token**, choisis le modèle **Edit Cloudflare Workers**, puis **Continue to summary → Create Token**. Copie le jeton affiché.

### 3. Donner ces trois secrets à GitHub

Sur GitHub : dépôt **life-planner → Settings → Secrets and variables → Actions → New repository secret**, trois fois :

| Nom | Valeur |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | le jeton de BotFather |
| `CLOUDFLARE_API_TOKEN` | le jeton Cloudflare |
| `CLOUDFLARE_ACCOUNT_ID` | ton Account ID |

### 4. Mettre l'assistant en ligne

Sur GitHub : **Actions → Assistant Telegram → Run workflow**. Au bout d'une minute environ, le résumé de l'exécution affiche l'**adresse de ton assistant** (`https://life-planner-assistant.<toi>.workers.dev`).

Ensuite, chaque modification de l'assistant est remise en ligne automatiquement.

### 5. Connecter Telegram depuis l'app

1. Life Planner → **Paramètres → Assistant Telegram** (la synchronisation doit être active).
2. Colle l'adresse de l'assistant, touche **Connecter Telegram**, puis **Démarrer** dans Telegram.
3. Touche **Envoyer un message test**, choisis l'heure du récap et le délai des rappels de rendez-vous.

### 6. (Facultatif) Alertes pour les e-mails importants

1. Paramètres → Assistant Telegram → active **Alertes pour les e-mails importants** et écris tes règles, une par ligne :
   `anna@exemple.fr` (un expéditeur), `@mutuelle.fr` (tout un domaine), `impôts` (un mot de l'expéditeur ou de l'objet), `-newsletter@exemple.fr` (jamais).
2. Touche **Copier le script Gmail**.
3. Sur ordinateur ou iPad, ouvre https://script.google.com avec ton compte Gmail → **Nouveau projet**, remplace le code par le script copié, enregistre.
4. En haut, choisis la fonction **installer** puis **Exécuter**, et autorise l'accès (Google affiche « application non validée » : c'est ton propre script, choisis « Paramètres avancés → Accéder au projet »).

Le script tourne chez Google toutes les 5 minutes, regarde les e-mails non lus des 2 derniers jours et n'envoie à l'assistant que ceux qui correspondent à tes règles ou qui parlent de facture ou de devis (expéditeur, objet et début du texte). Le repérage des factures se fait par mots-clés, sans IA : il est gratuit, mais peut rater un e-mail mal formulé. Tes règles se modifient ensuite uniquement dans l'app.

## Tester le parcours complet

Dans le planner : ajoute une tâche « Test » à une heure dans 5 minutes, ouvre-la et règle **Rappel → À l'heure**. Ferme l'app, verrouille l'iPhone. Le message arrive à l'heure dite (au plus une minute après) ; touche **Fait**, rouvre le planner : la tâche est cochée (dans « Voir ce qui est fait »).

## En cas de souci

- **Rien n'arrive** : Paramètres → Assistant Telegram affiche le dernier problème rencontré par l'assistant. « Suspendre les messages » doit être désactivé.
- **« Cet assistant est déjà associé à un autre compte »** : l'assistant ne sert qu'un seul compte Life Planner. Pour repartir de zéro, supprime le Worker dans Cloudflare puis relance le workflow.
- **Changer de bot** : remplace le secret `TELEGRAM_BOT_TOKEN` sur GitHub, relance le workflow, puis « Connecter Telegram » à nouveau.

## Développement

```
cd assistant && npm install
npx wrangler dev --test-scheduled      # http://127.0.0.1:8787, /__scheduled déclenche la tâche de chaque minute
node e2e/assistant.mjs                  # parcours complet (voir l'en-tête du fichier)
npx vitest run tests/assistant.test.ts  # logique des rappels, du récap et des boutons
```

Le code partagé avec l'app (développement des tâches récurrentes, horodatage pour la fusion) vit dans `src/lib/expand.ts` et `src/lib/sync/stamp.ts`, sans dépendance à la base locale.
