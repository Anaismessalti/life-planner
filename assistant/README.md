# Assistant Telegram du Life Planner

Un petit serveur gratuit (Cloudflare Workers) qui t'écrit sur Telegram à partir de ce que tu saisis dans le planner, même iPhone verrouillé et app fermée :

- **le récap du matin**, à l'heure choisie : « Aujourd'hui, tu as kiné à 11 h et un dîner à 20 h. Ta priorité : rappeler la mutuelle. » ;
- **un rappel avant chaque rendez-vous** (délai par défaut dans les Paramètres, ou celui du rendez-vous). Décalé, il est rappelé à sa nouvelle heure ; annulé ou supprimé, il n'est plus rappelé ;
- **un rappel pour les tâches qui ont une heure et un « Rappel »** (ou « à faire absolument »), avec **Fait**, **Dans 1 h** et **Demain**, qui modifient la même tâche dans le planner. Une tâche déjà cochée n'est pas relancée ; cochée dans l'app après le rappel, ses boutons disparaissent ;
- **le plan de la semaine** le dimanche soir (et `/semaine`) : tes jours, tes échéances, et des tâches « Plus tard » à caser en un bouton ;
- **le point de mi-journée** : ce qu'il te reste, et des idées si ta journée est légère ;
- **le bilan du soir** (et `/bilan`) : « Es-tu sortie aujourd'hui ? As-tu vu du monde ? », avec tes suivis du journal à cocher et ton humeur. Rien n'est demandé si tu as déjà rempli ta journée dans l'app ;
- en option, **tes e-mails** (via un petit script dans ton Gmail) : e-mails importants selon tes règles, **factures et devis** (tâche « Payer… » proposée), **rendez-vous Doctolib**, Maiia, Planity… (ajout, déplacement, annulation proposés en un bouton) ;
- en option, **tes paiements Apple Pay** (via un Raccourci iPhone) : chaque paiement est ajouté au budget, catégorie modifiable depuis Telegram.

Rien n'est ajouté ni modifié sans que tu touches un bouton, sauf les paiements Apple Pay (ajoutés directement, avec « Retirer du budget »).

## Comment ça marche

```
Life Planner (iPhone, iPad, Mac) ──synchro──▶ Firebase (ton projet) ◀── lecture chaque minute ── Assistant (Cloudflare) ──▶ Telegram
                                                    ▲                                                    │
                                                    └──────── « Fait », « Dans 1 h », « Demain » ◀───────┘
Gmail ── script Google (toutes les 5 min) ──▶ Assistant          iPhone ── Raccourci « Transaction » ──▶ Assistant
```

- **Rien ne change dans l'app** : tu continues à tout saisir dans le planner, qui reste utilisable hors ligne. L'assistant écrit dans Firebase comme un de tes appareils (fusion champ par champ).
- **À toi seule** : le jeton du bot reste sur le serveur (secret Cloudflare). L'assistant n'accepte que **ton adresse e-mail Life Planner** (secret `OWNER_EMAIL`) et **ton compte Telegram** (celui qui touche « Démarrer » avec le lien à usage unique, valable 15 min). Tout le reste est ignoré.
- **Tes données** : l'assistant garde une copie de tes tâches, rendez-vous et journal récents pour t'écrire même si Firebase est indisponible. « Déconnecter Telegram » efface cette copie. Les e-mails ne passent que par extraits (objet, expéditeur, début du texte), et jamais ceux qui contiennent un code de connexion ou un mot de passe.
- **Gratuit** : un Worker et un Durable Object sur l'offre gratuite de Cloudflare, un déclencheur chaque minute, environ 1 500 lectures Firestore par jour (gratuit jusqu'à 50 000).

## Installation (une seule fois, environ 30 minutes)

Tout peut se faire depuis l'iPhone, dans Safari. Seul le script Gmail (étape 6) est plus simple sur un ordinateur.

### 1. Créer ton bot dans Telegram

1. Dans Telegram, ouvre **@BotFather** et envoie `/newbot`.
2. Donne-lui un nom (ex. « Mon Planner »), puis un identifiant qui finit par `bot` (ex. `AnaisPlannerBot`).
3. BotFather te répond avec un **jeton** du type `123456789:AA…`. Garde-le pour l'étape 3, ne le partage avec personne.

### 2. Créer ton compte Cloudflare (gratuit)

Le site est en anglais ; voici les mots exacts à chercher.

1. Inscris-toi sur https://dash.cloudflare.com/sign-up, puis **confirme ton adresse e-mail** (lien reçu par mail) : sans ça, la mise en ligne échoue.
2. Dans le menu, ouvre **Workers & Pages** une première fois. Si Cloudflare propose de choisir ton sous-domaine `….workers.dev`, accepte.
3. Note ton **Account ID** : il est dans l'adresse de la page (`dash.cloudflare.com/<Account ID>/…`), ou à droite sur la page **Workers & Pages**.
4. Touche l'icône de profil → **My Profile → API Tokens → Create Token**, modèle **Edit Cloudflare Workers → Use template**.
   - **Account Resources** : Include → ton compte.
   - **Zone Resources** : Include → All zones.
   - **Continue to summary → Create Token**, puis copie le jeton (il n'est affiché qu'une fois).

### 3. Donner quatre secrets à GitHub

Sur GitHub (dans Safari, pas l'app GitHub) : dépôt **life-planner** → menu **⋯** → **Settings → Secrets and variables → Actions → New repository secret**, quatre fois :

| Nom | Valeur |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | le jeton de BotFather |
| `CLOUDFLARE_API_TOKEN` | le jeton Cloudflare |
| `CLOUDFLARE_ACCOUNT_ID` | ton Account ID |
| `OWNER_EMAIL` | l'adresse e-mail de ton compte de synchronisation Life Planner |

### 4. Mettre l'assistant en ligne

Sur GitHub : **Actions → Assistant Telegram → Run workflow → Run workflow**. Au bout d'une à deux minutes, ouvre l'exécution (coche verte) → **Summary** : l'**adresse de ton assistant** s'affiche (`https://life-planner-assistant.<toi>.workers.dev`).

Croix rouge ? Le résumé dit ce qui manque (un secret, l'e-mail Cloudflare non confirmé…). Ensuite, chaque modification de l'assistant est remise en ligne automatiquement.

### 5. Connecter Telegram depuis l'app

1. Life Planner → **Paramètres → Assistant Telegram** (la synchronisation doit être active, avec le compte de `OWNER_EMAIL`).
2. Colle l'adresse de l'assistant, touche **Connecter Telegram**, puis **Démarrer** dans Telegram. Reviens dans l'app : elle affiche « Connectée » en quelques secondes.
3. Touche **Envoyer un message test**, puis règle tes heures dans **Messages** (récap, plan de la semaine, point de mi-journée, bilan du soir, rappel des rendez-vous).

### 6. (Facultatif) Gmail : e-mails importants, factures, rendez-vous

1. Paramètres → Assistant Telegram → **Gmail** → active **E-mails : importants, factures, rendez-vous**.
2. Écris tes règles d'e-mails importants, une par ligne : `anna@exemple.fr` (un expéditeur), `@mutuelle.fr` (un domaine), `impôts` (un mot de l'expéditeur ou de l'objet), `-newsletter@exemple.fr` (jamais).
   Doctolib, Maiia, Keldoc, Planity, Treatwell, Calendly… sont reconnus d'office pour les rendez-vous ; ajoute ton coiffeur ou ton administration dans **Autres expéditeurs de rendez-vous**.
3. Touche **Copier le script Gmail**. Le plus simple : fais cette étape sur un ordinateur (Paramètres de l'app ouverts sur le Mac, ou envoie-toi le script).
4. Ouvre https://script.google.com avec ton compte Gmail → **Nouveau projet**, remplace tout le code par le script copié, puis 💾 Enregistrer.
5. En haut, choisis la fonction **installer** puis **Exécuter**. Google demande l'autorisation : **Examiner les autorisations** → ton compte → « Google n'a pas validé cette application » → **Paramètres avancés → Accéder à Sans titre (non sécurisé)** → **Autoriser**. C'est ton propre script : il n'est partagé avec personne.

Le script tourne chez Google toutes les 5 minutes. Il regarde les e-mails reçus depuis la veille (au premier lancement, seulement ceux de la dernière heure) et n'envoie à l'assistant que : les e-mails non lus qui correspondent à tes règles (objet, expéditeur, 200 premiers caractères), les factures et devis, et les rendez-vous (objet, expéditeur, 1 000 premiers caractères, pour lire le montant ou la date). Jamais un e-mail qui parle de code de vérification ou de mot de passe. Le repérage se fait par mots-clés, sans IA : gratuit, mais il peut rater un e-mail mal formulé.

Clé compromise ? **Changer la clé** dans la même section, puis recolle le nouveau script.

### 7. (Facultatif) Paiements Apple Pay

Sur l'iPhone (iOS 17 ou plus) :

1. Life Planner → Paramètres → Assistant Telegram → **Paiements Apple Pay → Préparer le Raccourci iPhone**. Touche l'adresse affichée pour la copier (elle contient ta clé : garde-la pour toi).
2. App **Raccourcis** → **Automatisation** → **+** (ou « Nouvelle automatisation ») → **Transaction**.
3. Choisis ta ou tes cartes (laisse les catégories cochées), coche **Exécuter immédiatement**, puis **Suivant** → **Nouveau raccourci vide**.
4. Ajoute l'action **Obtenir le contenu de l'URL** :
   - URL : colle l'adresse copiée ;
   - touche **Afficher plus** → Méthode **POST**, Corps de requête **JSON** ;
   - **Ajouter un nouveau champ → Texte**, clé `amount`, valeur : variable **Montant** (touche la variable « Transaction » puis choisis Montant) ;
   - **Ajouter un nouveau champ → Texte**, clé `merchant`, valeur : variable **Commerçant** (ou « Marchand » selon ta version d'iOS).
5. Touche **OK**. Au prochain paiement, Telegram t'écrit « 💳 23,40 € chez Monoprix · Ajouté à ton budget : Courses », avec les autres catégories et « Retirer du budget ».

Clé compromise ? **Changer la clé**, puis remplace l'adresse dans le Raccourci.

## Tester le parcours complet

1. Dans le planner : ajoute une tâche « Test » à une heure dans 5 minutes, ouvre-la et règle **Rappel → À l'heure**.
2. Ferme l'app, verrouille l'iPhone. Le message arrive à l'heure dite (au plus une minute après).
3. Touche **Fait**, rouvre le planner : la tâche est cochée (dans « Voir ce qui est fait »).

Puis, si tu les as installés : envoie-toi un e-mail « Facture » avec « 12,50 € » dans le texte, et paie un café avec Apple Pay.

## En cas de souci

- **Rien n'arrive** : Paramètres → Assistant Telegram affiche le dernier problème rencontré par l'assistant. « Suspendre les messages » (en bas de la carte) doit être désactivé.
- **« Ce compte Life Planner n’est pas celui autorisé pour cet assistant »** : le secret `OWNER_EMAIL` doit être exactement l'adresse de ta synchronisation. Corrige-le sur GitHub puis relance le workflow (étape 4).
- **Changer de bot** : remplace le secret `TELEGRAM_BOT_TOKEN` sur GitHub, relance le workflow, puis « Connecter Telegram » à nouveau.
- **Workflow vert mais pas d'adresse** : dans Cloudflare, **Workers & Pages → life-planner-assistant → Settings → Domains & Routes**, active `workers.dev`.

## Développement

```
cd assistant && npm install
npx wrangler dev --test-scheduled      # http://127.0.0.1:8787, /__scheduled déclenche la tâche de chaque minute
node e2e/assistant.mjs                  # parcours complet (voir l'en-tête du fichier)
npx vitest run tests/assistant.test.ts  # logique des rappels, du récap, des boutons, des e-mails et des paiements
```

Le code partagé avec l'app (développement des tâches récurrentes, horodatage pour la fusion) vit dans `src/lib/expand.ts` et `src/lib/sync/stamp.ts`, sans dépendance à la base locale.
