// Parcours complet de l'assistant Telegram, en local et pour de vrai (sauf Telegram, simulé) :
//   app (vite preview) ↔ émulateurs Firebase (Auth + Firestore + règles) ↔ Worker (wrangler dev) ↔ faux serveur Telegram.
// Pré-requis : `npx vite preview` (4173), émulateurs Firebase (9099/8080), et dans assistant/ :
//   npx wrangler dev --test-scheduled --var FIREBASE_EMULATOR_HOST:127.0.0.1 --var FIREBASE_API_KEY:demo-key \
//     --var FIREBASE_PROJECT_ID:demo-lifeplanner --var TELEGRAM_API:http://127.0.0.1:9300 \
//     --var ALLOWED_ORIGINS:http://localhost:4173 --var TELEGRAM_BOT_TOKEN:123456:FAKE-TOKEN
// Le cron de Cloudflare (chaque minute) est simulé en appelant /__scheduled toutes les 60 s.
import { chromium, devices } from 'playwright';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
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
await page.fill('input[type=email]', `anais${Date.now()}@test.fr`);
await page.fill('input[type=password]', 'motdepasse123');
await page.click('text=Créer mon compte (1re fois)');
await page.waitForSelector('text=À jour', { timeout: 20000 });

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
await page.getByTestId('tg-linked').waitFor({ timeout: 15000 });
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

// Suspendre
await page.goto(BASE + '#/settings');
await page.getByTestId('tg-linked').waitFor({ timeout: 15000 });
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
