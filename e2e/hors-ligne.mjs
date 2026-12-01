// Hors ligne et deux appareils, sur le build PWA de production (service worker actif) servi par `vite preview`,
// synchronisation réelle via les émulateurs Firebase (Auth + Firestore) sur 127.0.0.1. Chromium uniquement.
// Données fictives. Lancer d'abord : firebase emulators:start --project demo-lifeplanner --only auth,firestore
import { chromium, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const CFG = `const firebaseConfig = {\n  apiKey: "demo-key",\n  authDomain: "demo-lifeplanner.firebaseapp.com",\n  projectId: "demo-lifeplanner",\n  appId: "1:1:web:1",\n  emulatorHost: "127.0.0.1"\n};`;
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${c ? '' : x}`); };
const errors = [];
const browser = await chromium.launch();
const norm = (s) => (s || '').replace(/ | /g, ' ');

const idb = (page, store) => page.evaluate((store) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction(store).objectStore(store).getAll(); t.onsuccess = () => r(t.result); }; }), store);
async function device(name, dev, time) {
  const ctx = await browser.newContext({ ...dev, locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.clock.install({ time: new Date(time) });
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('text=Synchronisation entre appareils');
  return { ctx, page };
}
async function connect(page, create) {
  await page.locator('textarea[placeholder*="firebaseConfig"]').fill(CFG);
  await page.click('text=Enregistrer la configuration');
  await page.fill('input[type=email]', 'test@exemple.fr');
  await page.fill('input[type=password]', 'motdepasse123');
  await page.click(create ? 'text=Créer mon compte (1re fois)' : 'text=Se connecter');
  await page.waitForSelector('text=Connectée : test@exemple.fr', { timeout: 15000 });
  await page.waitForSelector('text=À jour', { timeout: 20000 });
}
const sync = async (page) => {
  await page.goto(BASE + '#/settings');
  await page.click('button:has-text("Synchroniser")');
  await page.waitForTimeout(1500);
  await page.waitForSelector('text=À jour', { timeout: 20000 });
};

// ---------- iPhone : premier chargement (le service worker met l'app en cache) ----------
const A = await device('iPhone', devices['iPhone 13'], '2026-11-30T08:00:00+01:00');
await A.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
await A.page.reload();
await A.page.waitForSelector('text=Synchronisation entre appareils');
ok('PWA : la page est servie par le service worker', await A.page.evaluate(() => !!navigator.serviceWorker.controller));
await connect(A.page, true);

// ---------- Hors ligne : une tâche et une dépense ----------
await A.ctx.setOffline(true);
await A.page.goto(BASE + '#/today');
await A.page.getByTestId('fab').click();
await A.page.getByTestId('quick-input').fill('Acheter du pain');
await A.page.keyboard.press('Enter');
await A.page.waitForTimeout(400);
await A.page.goto(BASE + '#/budget');
await A.page.getByRole('button', { name: 'Variables', exact: true }).click();
await A.page.getByRole('button', { name: 'Dépense', exact: true }).click();
await A.page.getByLabel('Montant').fill('12,50');
await A.page.locator('[role=dialog] input[placeholder="Facultatif"]').fill('Boulangerie hors ligne');
await A.page.getByRole('button', { name: 'Enregistrer' }).click();
await A.page.waitForTimeout(400);
// Fermer puis rouvrir l'app, toujours sans réseau
await A.page.close();
A.page = await A.ctx.newPage();
A.page.on('pageerror', (e) => errors.push(`iPhone: ${e.message}`));
await A.page.clock.install({ time: new Date('2026-11-30T08:10:00+01:00') });
await A.page.goto(BASE + '#/today');
await A.page.waitForSelector('[data-testid=task-board]', { timeout: 15000 });
ok('Hors ligne, app rouverte : elle s’ouvre (cache PWA)', true);
ok('Hors ligne, app rouverte : la tâche est là', (await A.page.locator('[data-testid=task-item]:has-text("Acheter du pain")').count()) === 1);
const exA = (await idb(A.page, 'expenses')).filter((e) => !e.deleted && e.note === 'Boulangerie hors ligne');
ok('Hors ligne, app rouverte : la dépense est là', exA.length === 1 && exA[0].amount === 12.5, JSON.stringify(exA));
ok('Hors ligne : les deux saisies attendent dans la file d’envoi', (await idb(A.page, 'outbox')).length >= 2);
// Réseau rétabli
await A.ctx.setOffline(false);
await A.page.evaluate(() => window.dispatchEvent(new Event('online')));
await sync(A.page);
ok('Réseau rétabli : file d’envoi vidée', (await idb(A.page, 'outbox')).length === 0, String((await idb(A.page, 'outbox')).length));

// ---------- iPad : second appareil ----------
const B = await device('iPad', devices['iPad (gen 7)'] || { viewport: { width: 810, height: 1080 } }, '2026-11-30T08:20:00+01:00');
await connect(B.page, false);
await sync(B.page);
const tB = (await idb(B.page, 'tasks')).filter((t) => !t.deleted && t.title === 'Acheter du pain');
const eB = (await idb(B.page, 'expenses')).filter((e) => !e.deleted && e.note === 'Boulangerie hors ligne');
ok('iPad : la tâche hors ligne arrive une seule fois', tB.length === 1, String(tB.length));
ok('iPad : la dépense hors ligne arrive une seule fois (12,50 €)', eB.length === 1 && eB[0].amount === 12.5, JSON.stringify(eB));
await B.page.goto(BASE + '#/budget');
await B.page.getByRole('button', { name: 'Variables', exact: true }).click();
await B.page.waitForTimeout(400);
const lines = await B.page.locator("button:has-text(\"Boulangerie hors ligne\")").count();
ok("iPad : une seule ligne « Boulangerie hors ligne » dans le budget", lines === 1, String(lines));

// ---------- Cochée sur l'iPhone le soir, iPad rouvert le lendemain ----------
await B.page.goto(BASE + '#/today');
await B.page.waitForTimeout(500);
// L'iPad reste ouvert en arrière-plan (comme une PWA iOS) ; l'iPhone coche la tâche le soir.
await A.page.clock.setSystemTime(new Date('2026-11-30T21:00:00+01:00'));
await A.page.goto(BASE + '#/today');
await A.page.locator('[data-testid=task-item]:has-text("Acheter du pain") button[aria-label="Marquer comme faite"]').click();
await A.page.waitForTimeout(400);
await sync(A.page);
// Le lendemain matin, l'iPad revient au premier plan
await B.page.clock.setSystemTime(new Date('2026-12-01T08:00:00+01:00'));
await B.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await B.page.waitForTimeout(4000);
const pain = (await idb(B.page, 'tasks')).find((t) => t.title === 'Acheter du pain');
ok('iPad le lendemain : la tâche reste terminée', pain?.status === 'done', JSON.stringify(pain && { status: pain.status, date: pain.date }));
ok('iPad le lendemain : pas reportée au 1er décembre ni comptée comme reportée', pain?.date === '2026-11-30' && !pain.postponeCount, JSON.stringify(pain && { date: pain.date, postponeCount: pain.postponeCount }));
await sync(B.page);
await sync(A.page);
const painA = (await idb(A.page, 'tasks')).find((t) => t.title === 'Acheter du pain');
ok('iPhone après synchro : toujours terminée le 30 novembre', painA?.status === 'done' && painA.date === '2026-11-30', JSON.stringify(painA && { status: painA.status, date: painA.date }));

console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
if (errors.length) console.log('Erreurs JS :', errors);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
