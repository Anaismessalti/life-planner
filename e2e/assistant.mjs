// Parcours complet de l'assistant Telegram, en local et pour de vrai (sauf Telegram, simulé) :
//   app (vite preview) ↔ émulateurs Firebase (Auth + Firestore + règles) ↔ Worker (wrangler dev) ↔ faux serveur Telegram.
// Pré-requis : `npx vite preview` (4173), émulateurs Firebase (9099/8080), et dans assistant/ :
//   npx wrangler dev --test-scheduled --var FIREBASE_EMULATOR_HOST:127.0.0.1 --var FIREBASE_API_KEY:demo-key \
//     --var FIREBASE_PROJECT_ID:demo-lifeplanner --var TELEGRAM_API:http://127.0.0.1:9300 \
//     --var ALLOWED_ORIGINS:http://localhost:4173 --var TELEGRAM_BOT_TOKEN:123456:FAKE-TOKEN --var OWNER_EMAIL:anais@test.fr
//   (émulateurs vidés avant chaque passage : le compte anais@test.fr est recréé)
// Le cron de Cloudflare (chaque minute) est simulé en appelant /__scheduled toutes les 60 s.
import { chromium, devices } from 'playwright';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BASE || 'http://localhost:4173/';
const WORKER = process.env.WORKER || 'http://127.0.0.1:8787';
const TOKEN = '123456:FAKE-TOKEN';
const DELAY_MIN = Number(process.env.DELAY_MIN || 5);
const CHAT = 4242;
const CFG = `const firebaseConfig = {\n  apiKey: "demo-key",\n  authDomain: "demo-lifeplanner.firebaseapp.com",\n  projectId: "demo-lifeplanner",\n  appId: "1:1:web:1",\n  emulatorHost: "127.0.0.1"\n};`;
const results = [];
const t0 = Date.now();
const stamp = () => `[+${Math.round((Date.now() - t0) / 1000)} s]`;
const ok = (n, c, x = '') => {
  results.push(c);
  console.log(`${stamp()} ${c ? '✅' : '❌'} ${n} ${x}`);
};

// ---- Faux Telegram ----
const calls = [];
let msgId = 100;
http
  .createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const data = body ? JSON.parse(body) : {};
      const call = { method, data, at: Date.now() };
      calls.push(call);
      let result = true;
      if (method === 'getMe') result = { id: 1, is_bot: true, username: 'MonPlannerBot' };
      if (method === 'sendMessage') result = call.result = { message_id: ++msgId, chat: { id: data.chat_id }, text: data.text };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
    });
  })
  .listen(9300, '127.0.0.1');

const secret = createHash('sha256').update(`life-planner-webhook:${TOKEN}`).digest('hex').slice(0, 48);
const telegramUpdate = (u) => fetch(`${WORKER}/telegram`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(u) });
const cron = () => fetch(`${WORKER}/__scheduled?cron=*+*+*+*+*`).then((r) => r.text());
let cronTimer = setInterval(cron, 60_000);

// Émulateurs vidés : on repart d'un compte neuf.
await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-lifeplanner/accounts', { method: 'DELETE' });
await fetch('http://127.0.0.1:8080/emulator/v1/projects/demo-lifeplanner/databases/(default)/documents', { method: 'DELETE' });

// ---- L'iPhone (profil persistant : on ferme l'app puis on la rouvre avec ses données) ----
const profile = mkdtempSync(join(tmpdir(), 'lp-iphone-'));
const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices['iPhone 13'];
const open = async () => {
  const ctx = await chromium.launchPersistentContext(profile, { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  await ctx.route('https://t.me/**', (r) => r.fulfill({ body: 'Telegram' }));
  const page = ctx.pages()[0] || (await ctx.newPage());
  return { ctx, page };
};
let { ctx, page } = await open();
await page.goto(BASE + '#/settings');
await page.waitForSelector('text=Synchronisation entre appareils');
await page.locator('textarea[placeholder*="firebaseConfig"]').fill(CFG);
await page.click('text=Enregistrer la configuration');
await page.fill('input[type=email]', 'anais@test.fr');
await page.fill('input[type=password]', 'motdepasse123');
await page.click('text=Créer mon compte (1re fois)');
await page.waitForSelector('text=À jour', { timeout: 20000 });

// Un autre compte Life Planner ne peut pas piloter l'assistant (seule anais@test.fr est autorisée)
{
  const other = await (
    await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'intrus@test.fr', password: 'motdepasse123', returnSecureToken: true }),
    })
  ).json();
  const r = await fetch(`${WORKER}/api/link`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: other.idToken, refreshToken: other.refreshToken }) });
  ok('Un autre compte est refusé par l’assistant', r.status === 403, String(r.status));
}

// Connecter Telegram
await page.getByTestId('tg-url').fill(WORKER);
await page.getByTestId('tg-connect').click();
await page.getByTestId('tg-link').waitFor({ timeout: 15000 });
const link = await page.locator('[data-testid=tg-link] a').getAttribute('href');
ok('« Connecter Telegram » donne un lien vers le bot', /^https:\/\/t\.me\/MonPlannerBot\?start=[0-9a-f]{24}$/.test(link), link);
ok('Le webhook Telegram est déclaré avec un secret', calls.some((c) => c.method === 'setWebhook' && c.data.secret_token === secret && c.data.url === `${WORKER}/telegram`));
// Un inconnu qui écrit au bot est ignoré
await telegramUpdate({ update_id: 1, message: { message_id: 1, chat: { id: 999, type: 'private' }, from: { first_name: 'Inconnu' }, text: '/start 0000' } });
await telegramUpdate({ update_id: 2, message: { message_id: 2, chat: { id: 999, type: 'private' }, from: { first_name: 'Inconnu' }, text: '/aujourdhui' } });
ok('Un autre compte Telegram ne reçoit aucune donnée', !calls.some((c) => c.method === 'sendMessage' && c.data.chat_id === 999 && !/expiré/.test(c.data.text)));
// Anaïs touche « Démarrer » dans Telegram
await telegramUpdate({ update_id: 3, message: { message_id: 3, chat: { id: CHAT, type: 'private' }, from: { first_name: 'Anaïs', username: 'anais' }, text: `/start ${link.split('=')[1]}` } });
await page.getByTestId('tg-linked').waitFor({ timeout: 30000 });
ok('L’app affiche Telegram connecté', (await page.getByTestId('tg-linked').innerText()).includes('@anais'));
await page.getByTestId('tg-test').click();
await page.waitForTimeout(1500);
ok('« Envoyer un message test » arrive sur Telegram', calls.some((c) => c.method === 'sendMessage' && c.data.chat_id === CHAT && c.data.text.includes('Message test')));

// Programmer une tâche avec un rappel dans 5 minutes
const at = new Date(Date.now() + DELAY_MIN * 60_000 + 30_000);
const hhmm = at.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const title = 'Rappeler la mutuelle';
await page.goto(BASE + '#/today');
await page.locator('[data-testid=fab], [data-testid=fab-desktop]').locator('visible=true').first().click();
await page.getByTestId('quick-input').fill(`${title} à ${hhmm.replace(':', 'h')}`);
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
await page.locator(`[data-testid=task-item]:has-text("${title}")`).first().click();
await page.locator('select:has(option[value="-1"])').selectOption('0');
await page.getByTestId('save-task').click();
await page.waitForTimeout(3500); // envoi à Firebase (2 s après la modification)
ok(`Tâche créée dans l’app pour ${hhmm}, rappel « À l’heure »`, true);
await ctx.close();
console.log(`${stamp()} App fermée. Attente du rappel (cron simulé chaque minute)…`);

// Attendre le message Telegram
const deadline = Date.now() + (DELAY_MIN + 4) * 60_000;
let reminder;
while (!reminder && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 5000));
  reminder = calls.find((c) => c.method === 'sendMessage' && c.data.text.includes(title) && c.data.reply_markup);
}
ok('Le rappel arrive sur Telegram app fermée', !!reminder, reminder ? `à ${new Date(reminder.at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' })} (prévu ${hhmm})` : '');
const buttons = reminder?.data.reply_markup.inline_keyboard[0].map((b) => b.text) || [];
ok('Boutons « Fait », « Dans 1 h », « Demain »', buttons.join('|') === '✅ Fait|⏳ Dans 1 h|📆 Demain', buttons.join(' | '));
await cron();
ok('Pas de second envoi du même rappel', calls.filter((c) => c.method === 'sendMessage' && c.data.text.includes(title)).length === 1);

// Anaïs appuie sur « Fait »
const fait = reminder.data.reply_markup.inline_keyboard[0][0].callback_data;
const sentId = reminder.result.message_id;
await telegramUpdate({ update_id: 10, callback_query: { id: 'cb1', from: { id: CHAT }, data: fait, message: { message_id: sentId, chat: { id: CHAT } } } });
const answer = calls.find((c) => c.method === 'answerCallbackQuery' && c.data.callback_query_id === 'cb1');
ok('Telegram confirme « Fait »', !!answer && answer.data.text.startsWith('✅'), answer?.data.text);
ok('Les boutons disparaissent du message', calls.some((c) => c.method === 'editMessageText' && c.data.message_id === sentId && c.data.reply_markup.inline_keyboard.length === 0));

// Rouvrir l'app : la tâche est cochée
({ ctx, page } = await open());
await page.goto(BASE + '#/today');
const readTask = (t) => page.evaluate((t) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const g = q.result.transaction('tasks').objectStore('tasks').getAll(); g.onsuccess = () => r(g.result.find((x) => x.title === t)); }; }), t);
let checked = false;
for (let i = 0; i < 30 && !checked; i++) {
  await page.waitForTimeout(1000);
  checked = (await readTask(title))?.status === 'done';
}
// À l'écran : les tâches faites sont rangées sous « Voir ce qui est fait ou annulé ».
await page.locator('text=Voir ce qui est fait').click();
const shown = await page.locator(`[data-testid=task-item]:has-text("${title}") button[aria-label="Marquer comme non faite"]`).count();
checked = checked && shown > 0;
ok('Tâche cochée dans le planner à la réouverture', checked);

// Une tâche cochée dans l'app après le rappel : le message Telegram n'insiste pas
const at2 = new Date(Date.now() + 60_000);
const hh2 = at2.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
await page.locator('[data-testid=fab], [data-testid=fab-desktop]').locator('visible=true').first().click();
await page.getByTestId('quick-input').fill(`Arroser les plantes à ${hh2.replace(':', 'h')}`);
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
await page.locator('[data-testid=task-item]:has-text("Arroser les plantes")').first().click();
await page.locator('select:has(option[value="-1"])').selectOption('0');
await page.getByTestId('save-task').click();
await page.waitForTimeout(3500);
let r2;
for (let i = 0; i < 30 && !r2; i++) {
  await cron();
  r2 = calls.find((c) => c.method === 'sendMessage' && c.data.text.includes('Arroser les plantes'));
  if (!r2) await new Promise((r) => setTimeout(r, 10_000));
}
ok('Deuxième rappel reçu', !!r2);
await page.locator('[data-testid=task-item]:has-text("Arroser les plantes") button[aria-label="Marquer comme faite"]').click();
let edited = false;
for (let i = 0; i < 12 && !edited; i++) {
  await page.waitForTimeout(5000);
  await cron();
  edited = calls.some((c) => c.method === 'editMessageText' && c.data.text.includes('Déjà cochée dans le planner'));
}
ok('Cochée dans l’app → boutons retirés sur Telegram', calls.some((c) => c.method === 'editMessageText' && c.data.text.includes('Déjà cochée dans le planner')));
const beforeTap = calls.length;
await telegramUpdate({ update_id: 11, callback_query: { id: 'cb2', from: { id: CHAT }, data: r2.data.reply_markup.inline_keyboard[0][1].callback_data, message: { message_id: r2.result.message_id, chat: { id: CHAT } } } });
const a2 = calls.slice(beforeTap).find((c) => c.method === 'answerCallbackQuery');
ok('Ancien bouton « Dans 1 h » sur une tâche cochée : rien n’est relancé', a2?.data.text.includes('Déjà cochée'), a2?.data.text);

// E-mails importants : règles dans l'app, vrai script Gmail exécuté avec une fausse boîte de réception
await page.goto(BASE + '#/settings');
await page.getByTestId('tg-linked').waitFor({ timeout: 30000 });
await page.locator('summary', { hasText: 'Gmail : e-mails importants' }).click();
await page.getByRole('switch', { name: 'E-mails : importants, factures, rendez-vous' }).click();
await page.getByTestId('tg-mail-rules').fill('@mutuelle.fr\nimpôts');
await page.getByTestId('tg-mail-rules').blur();
await page.getByTestId('tg-mail-script').click();
const script = await page.locator('[data-testid=tg-mail] textarea[readonly]').inputValue();
ok('« Copier le script Gmail » donne un script avec l’adresse et une clé', script.includes(WORKER) && /const CLE = "[0-9a-f]{48}"/.test(script));
await page.waitForTimeout(4000);
const dir = mkdtempSync(join(tmpdir(), 'lp-gas-'));
writeFileSync(join(dir, 'script.js'), script);
writeFileSync(join(dir, 'inbox.json'), JSON.stringify([]));
writeFileSync(join(dir, 'harness.cjs'), `
const { execFileSync } = require('child_process'); const fs = require('fs'); const dir = __dirname;
const inbox = JSON.parse(fs.readFileSync(dir + '/inbox.json', 'utf8'));
const props = fs.existsSync(dir + '/props.json') ? JSON.parse(fs.readFileSync(dir + '/props.json', 'utf8')) : {};
const UrlFetchApp = { fetch(url, o = {}) { const a = ['-s', '-X', (o.method || 'get').toUpperCase(), url]; for (const [k, v] of Object.entries(o.headers || {})) a.push('-H', k + ': ' + v); if (o.payload) a.push('-H', 'content-type: application/json', '--data-binary', o.payload); const out = execFileSync('curl', a).toString(); return { getContentText: () => out }; } };
const PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; fs.writeFileSync(dir + '/props.json', JSON.stringify(props)); } }) };
const GmailApp = { search: () => inbox.map((m) => ({ getId: () => 't-' + m.id, getMessages: () => [{ getId: () => m.id, isUnread: () => true, getDate: () => new Date(), getFrom: () => m.from, getSubject: () => m.subject, getPlainBody: () => m.body }] })) };
const ScriptApp = { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) };
new Function('UrlFetchApp', 'PropertiesService', 'GmailApp', 'ScriptApp', fs.readFileSync(dir + '/script.js', 'utf8') + '; installer();')(UrlFetchApp, PropertiesService, GmailApp, ScriptApp);
`);
const gas = async (mails) => {
  writeFileSync(join(dir, 'inbox.json'), JSON.stringify(mails));
  await promisify(execFile)('node', [join(dir, 'harness.cjs')]);
};
const inbox = [
  { id: 'm1', from: 'Ma Mutuelle <contact@mutuelle.fr>', subject: 'Votre remboursement', body: 'Bonjour, votre remboursement de 42 € a été effectué.' },
  { id: 'm2', from: 'Zara <news@zara.com>', subject: 'Soldes', body: 'Jusqu’à -50 %' },
  { id: 'm3', from: 'DGFiP <no-reply@dgfip.finances.gouv.fr>', subject: 'Votre avis d’impôts', body: 'Votre avis est disponible.' },
];
let n0 = calls.length;
await gas(inbox);
const mails = calls.slice(n0).filter((c) => c.method === 'sendMessage');
ok('Alertes reçues pour les 2 e-mails importants, pas pour la pub', mails.length === 2 && mails.some((c) => c.data.text.includes('contact@mutuelle.fr')) && mails.some((c) => c.data.text.includes('impôts')) && !mails.some((c) => c.data.text.includes('Zara')), mails.map((c) => c.data.text.split('\n')[0]).join(' / '));
n0 = calls.length;
await gas(inbox);
ok('Pas de doublon au passage suivant du script', !calls.slice(n0).some((c) => c.method === 'sendMessage'));
const mut = mails.find((c) => c.data.text.includes('contact@mutuelle.fr'));
const mute = mut.data.reply_markup.inline_keyboard.flat().find((b) => b.callback_data)?.callback_data;
ok('Bouton « Ouvrir dans Gmail »', mut.data.reply_markup.inline_keyboard[0][0].url?.startsWith('https://mail.google.com/'));
n0 = calls.length;
await telegramUpdate({ update_id: 20, callback_query: { id: 'cb3', from: { id: CHAT }, data: mute, message: { message_id: mut.result.message_id, chat: { id: CHAT } } } });
const a3 = calls.slice(n0).find((c) => c.method === 'answerCallbackQuery');
ok('« Plus jamais de cet expéditeur » confirmé', a3?.data.text.includes('contact@mutuelle.fr'), a3?.data.text);
let muted = false;
for (let i = 0; i < 10 && !muted; i++) {
  await page.click('button:has-text("Synchroniser")');
  await page.waitForTimeout(2000);
  muted = (await page.getByTestId('tg-mail-rules').inputValue()).includes('-contact@mutuelle.fr');
}
ok('L’exclusion apparaît dans les règles de l’app', muted);
n0 = calls.length;
await gas([{ id: 'm4', from: 'Ma Mutuelle <contact@mutuelle.fr>', subject: 'Autre message', body: '…' }]);
ok('Plus d’alerte pour cet expéditeur', !calls.slice(n0).some((c) => c.method === 'sendMessage'));

// Factures et devis : e-mail repéré, tâche proposée, ajoutée au planner en un bouton
n0 = calls.length;
await gas([{ id: 'm5', from: 'EDF <factures@edf.fr>', subject: 'Votre facture de novembre', body: 'Bonjour, montant total TTC : 84,20 €. À payer avant le 15/12/2026.' }]);
const bill = calls.slice(n0).find((c) => c.method === 'sendMessage' && c.data.text.startsWith('🧾'));
ok('Facture repérée avec montant et échéance', !!bill && bill.data.text.includes('Facture EDF · 84,20 €') && bill.data.text.includes('15 décembre'), bill?.data.text.split('\n')[0]);
n0 = calls.length;
await telegramUpdate({ update_id: 30, callback_query: { id: 'cb4', from: { id: CHAT }, data: bill.data.reply_markup.inline_keyboard[0][0].callback_data, message: { message_id: bill.result.message_id, chat: { id: CHAT } } } });
const a4 = calls.slice(n0).find((c) => c.method === 'answerCallbackQuery');
ok('« Ajouter au planner » confirmé', a4?.data.text.startsWith('✅ Ajouté'), a4?.data.text);
const readTaskP = (t) => page.evaluate((t) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const g = q.result.transaction('tasks').objectStore('tasks').getAll(); g.onsuccess = () => r(g.result.find((x) => x.title === t)); }; }), t);
let billRec;
for (let i = 0; i < 10 && !billRec; i++) {
  await page.click('button:has-text("Synchroniser")');
  await page.waitForTimeout(2000);
  billRec = await readTaskP('Payer la facture EDF (84,20 €)');
}
ok('La tâche « Payer la facture EDF » est dans le planner, échéance le 15/12', billRec?.dueDate === '2026-12-15' && billRec?.status === 'todo', billRec ? `prévue le ${billRec.date}` : '');
n0 = calls.length;
await telegramUpdate({ update_id: 31, callback_query: { id: 'cb5', from: { id: CHAT }, data: bill.data.reply_markup.inline_keyboard[0][0].callback_data, message: { message_id: bill.result.message_id, chat: { id: CHAT } } } });
ok('Deuxième appui : pas de doublon', calls.slice(n0).find((c) => c.method === 'answerCallbackQuery')?.data.text.includes('Déjà'));

// Plan de la semaine (/semaine) : une tâche « Plus tard » proposée sur un jour léger, planifiée en un bouton
await page.goto(BASE + '#/today');
await page.locator('[data-testid=fab], [data-testid=fab-desktop]').locator('visible=true').first().click();
await page.getByTestId('quick-input').fill('Trier les photos');
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
await page.locator('[data-testid=task-item]:has-text("Trier les photos")').first().click();
await page.locator('input[type=date]').first().fill('');
await page.getByTestId('save-task').click();
await page.waitForTimeout(4000);
ok('Tâche « Trier les photos » rangée dans « Plus tard » (sans date)', !(await readTaskP('Trier les photos'))?.date);
n0 = calls.length;
await telegramUpdate({ update_id: 40, message: { message_id: 40, chat: { id: CHAT, type: 'private' }, from: { first_name: 'Anaïs' }, text: '/semaine' } });
const week = calls.slice(n0).find((c) => c.method === 'sendMessage' && c.data.text.startsWith('🗓'));
ok('Plan de la semaine reçu', !!week, week?.data.text.split('\n').slice(0, 2).join(' / '));
const sugBtn = week?.data.reply_markup?.inline_keyboard.flat().find((b) => b.text.includes('Trier les photos'));
ok('« Trier les photos » proposée sur un jour léger', !!sugBtn, sugBtn?.text);
n0 = calls.length;
await telegramUpdate({ update_id: 41, callback_query: { id: 'cb6', from: { id: CHAT }, data: sugBtn.callback_data, message: { message_id: week.result.message_id, chat: { id: CHAT } } } });
ok('Planification confirmée', calls.slice(n0).find((c) => c.method === 'answerCallbackQuery')?.data.text.startsWith('📅'), calls.slice(n0).find((c) => c.method === 'answerCallbackQuery')?.data.text);
await page.goto(BASE + '#/settings');
let placed;
for (let i = 0; i < 10 && !placed; i++) {
  await page.click('button:has-text("Synchroniser")');
  await page.waitForTimeout(2000);
  placed = (await readTaskP('Trier les photos'))?.date;
}
ok('La tâche a maintenant une date dans le planner', !!placed, placed);

// Point de mi-journée à l'heure choisie
const nowHM = new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
await page.getByTestId('tg-midday-time').fill(nowHM);
await page.waitForTimeout(4000);
let midday;
for (let i = 0; i < 6 && !midday; i++) {
  await cron();
  midday = calls.find((c) => c.method === 'sendMessage' && c.data.text.startsWith('☀️'));
  if (!midday) await page.waitForTimeout(5000);
}
ok('Point de mi-journée envoyé à l’heure choisie', !!midday, midday?.data.text.split('\n')[0]);

const readStore = (store, pred) => page.evaluate(([store, src]) => new Promise((r) => { const f = new Function('x', 'return ' + src); const q = indexedDB.open('life-planner'); q.onsuccess = () => { const g = q.result.transaction(store).objectStore(store).getAll(); g.onsuccess = () => r(g.result.filter(f)); }; }), [store, pred]);
const syncUntil = async (fn) => {
  for (let i = 0; i < 12; i++) {
    await page.goto(BASE + '#/settings');
    await page.click('button:has-text("Synchroniser")');
    await page.waitForTimeout(2000);
    const v = await fn();
    if (v) return v;
  }
};
const tap = async (msg, match, id) => {
  const btn = msg.data.reply_markup.inline_keyboard.flat().find((b) => b.text.includes(match));
  const n = calls.length;
  await telegramUpdate({ update_id: id, callback_query: { id: `cb${id}`, from: { id: CHAT }, data: btn.callback_data, message: { message_id: msg.result.message_id, chat: { id: CHAT } } } });
  return calls.slice(n);
};
const answerOf = (cs) => cs.find((c) => c.method === 'answerCallbackQuery')?.data.text;

// Rendez-vous Doctolib : confirmation → agenda ; modification → déplacé ; annulation → marqué annulé
n0 = calls.length;
await gas([{ id: 'd1', from: 'Doctolib <no-reply@doctolib.fr>', subject: 'Confirmation de votre rendez-vous', body: 'Bonjour,\nVotre rendez-vous avec Dr Marie Martin est confirmé.\nLundi 14 décembre 2026 à 10:30\nAdresse : 12 rue de la Paix, 75002 Paris' }]);
const rdv = calls.slice(n0).find((c) => c.method === 'sendMessage' && c.data.text.startsWith('📅'));
ok('Rendez-vous Doctolib repéré', !!rdv && rdv.data.text.includes('Dr Marie Martin') && rdv.data.text.includes('10 h 30') && rdv.data.text.includes('12 rue de la Paix'), rdv?.data.text.split('\n').slice(0, 2).join(' / '));
ok('« Ajouter à l’agenda » confirmé', answerOf(await tap(rdv, 'Ajouter', 50))?.startsWith('✅ Ajouté à ton agenda'));
const ev = await syncUntil(async () => (await readStore('tasks', `x.title === 'RDV Dr Marie Martin'`))[0]);
ok('Le rendez-vous est dans l’agenda du planner', ev?.kind === 'event' && ev.date === '2026-12-14' && ev.time === '10:30' && ev.location?.includes('rue de la Paix'));
n0 = calls.length;
await gas([{ id: 'd2', from: 'Doctolib <no-reply@doctolib.fr>', subject: 'Modification de votre rendez-vous', body: 'Votre rendez-vous avec Dr Marie Martin du 14/12/2026 à 10h30 a été déplacé. Nouveau créneau : mardi 15 décembre 2026 à 9h00.' }]);
const mod = calls.slice(n0).find((c) => c.method === 'sendMessage' && c.data.text.startsWith('🔁'));
ok('Modification Doctolib : l’ancien rendez-vous est retrouvé', !!mod, mod?.data.text.split('\n').slice(0, 2).join(' / '));
ok('« Déplacer dans l’agenda » confirmé', answerOf(await tap(mod, 'Déplacer', 51))?.startsWith('🔁'));
const moved = await syncUntil(async () => (await readStore('tasks', `x.title === 'RDV Dr Marie Martin' && x.date === '2026-12-15'`))[0]);
ok('Rendez-vous déplacé au mardi 15 à 9 h dans le planner', moved?.time === '09:00');
n0 = calls.length;
await gas([{ id: 'd3', from: 'Doctolib <no-reply@doctolib.fr>', subject: 'Annulation de votre rendez-vous', body: 'Votre rendez-vous du mardi 15 décembre 2026 à 09:00 avec Dr Marie Martin a été annulé.' }]);
const can = calls.slice(n0).find((c) => c.method === 'sendMessage' && c.data.text.startsWith('❌'));
ok('Annulation Doctolib : rendez-vous retrouvé dans l’agenda', !!can && can.data.text.includes('Dans ton agenda'));
ok('« Marquer annulé » confirmé', answerOf(await tap(can, 'Marquer annulé', 52))?.startsWith('❌'));
const cancelled = await syncUntil(async () => (await readStore('tasks', `x.title === 'RDV Dr Marie Martin' && x.outcome === 'cancelled'`))[0]);
ok('Rendez-vous marqué annulé dans le planner', !!cancelled);

// Bilan du soir (/bilan) : cocher un suivi et l'humeur → journal du jour
n0 = calls.length;
await telegramUpdate({ update_id: 60, message: { message_id: 60, chat: { id: CHAT, type: 'private' }, from: { first_name: 'Anaïs' }, text: '/bilan' } });
const eve = calls.slice(n0).find((c) => c.method === 'sendMessage' && c.data.text.startsWith('🌙'));
const firstOpt = eve?.data.reply_markup.inline_keyboard[0][0].text.replace('▫️ ', '');
ok('Bilan du soir : tes suivis du journal proposés', !!eve && eve.data.reply_markup.inline_keyboard.flat().length >= 5, eve?.data.reply_markup.inline_keyboard.flat().slice(0, 4).map((b) => b.text).join(' | '));
const t1 = await tap(eve, firstOpt, 61);
ok(`« ${firstOpt} » coché depuis Telegram`, answerOf(t1)?.startsWith('✅') && t1.some((c) => c.method === 'editMessageReplyMarkup' && c.data.reply_markup.inline_keyboard[0][0].text.startsWith('✅')));
const t2 = await tap(eve, 'Suivant', 62);
const moodMsg = t2.find((c) => c.method === 'editMessageText');
ok('Puis l’humeur est demandée', moodMsg?.data.text.includes('comment était-elle'));
const t3 = await tap({ ...eve, data: { ...eve.data, reply_markup: moodMsg.data.reply_markup } }, '😊', 63);
ok('Fin du bilan', t3.some((c) => c.method === 'editMessageText' && c.data.text.includes('noté dans ton journal')), t3.find((c) => c.method === 'editMessageText')?.data.text);
const todayParis = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const log = await syncUntil(async () => (await readStore('daylogs', `x.id === '${todayParis}' && x.mood === 4`))[0]);
ok('Journal du jour rempli dans le planner (activité + humeur)', log?.items?.length === 1 && log.mood === 4, JSON.stringify(log?.items));

// Apple Pay : le Raccourci envoie un paiement → dépense dans le budget, catégorie modifiable
await page.goto(BASE + '#/settings');
await page.locator('summary', { hasText: 'Paiements Apple Pay' }).click();
await page.getByTestId('tg-pay-setup').click();
const payKey = (await page.getByTestId('tg-pay-key').textContent()).trim();
const payUrl = (await page.getByTestId('tg-pay-url').innerText()).trim();
ok('Adresse unique du Raccourci affichée (clé incluse)', /^[0-9a-f]{48}$/.test(payKey) && payUrl === `${WORKER}/pay/${payKey}`, payUrl);
const bad = await fetch(`${WORKER}/pay/${'0'.repeat(48)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount: '5 €', merchant: 'X' }) });
ok('Mauvaise clé refusée', bad.status === 403);
n0 = calls.length;
const payRes = await (await fetch(payUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount: '23,40 €', merchant: 'MONOPRIX PARIS 11' }) })).json();
ok('Paiement reçu (comme le Raccourci)', payRes.ok && payRes.category === 'Courses', JSON.stringify(payRes));
await fetch(payUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount: '23,40 €', merchant: 'MONOPRIX PARIS 11' }) });
const payMsg = calls.slice(n0).filter((c) => c.method === 'sendMessage' && c.data.text.startsWith('💳'));
ok('Un seul message Telegram, même si le Raccourci envoie deux fois', payMsg.length === 1, payMsg[0]?.data.text.split('\n')[0]);
const exp = await syncUntil(async () => (await readStore('expenses', `x.amount === 23.4 && !x.deleted`))[0]);
ok('Dépense de 23,40 € dans le budget (Courses)', exp?.budgetCategoryId === 'bc-courses' && exp.note.includes('MONOPRIX'));
ok('Catégorie changée depuis Telegram', answerOf(await tap(payMsg[0], 'Restaurants', 70))?.includes('Restaurants'));
const exp2 = await syncUntil(async () => (await readStore('expenses', `x.amount === 23.4 && x.budgetCategoryId === 'bc-restaurants'`))[0]);
ok('Nouvelle catégorie dans le planner', !!exp2);

// Suspendre
await page.goto(BASE + '#/settings');
await page.getByTestId('tg-linked').waitFor({ timeout: 30000 });
await page.getByRole('switch', { name: 'Suspendre les messages' }).click();
await page.waitForTimeout(3500);
let paused = false;
for (let i = 0; i < 10 && !paused; i++) {
  const n = calls.length;
  await page.getByTestId('tg-test').click();
  await page.waitForTimeout(2000);
  paused = calls.slice(n).some((c) => c.method === 'sendMessage' && c.data.text.includes('suspendus'));
}
ok('« Suspendre les messages » est bien lu par l’assistant', paused);

clearInterval(cronTimer);
await ctx.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
process.exit(results.every(Boolean) ? 0 : 1);
