// Synchronisation réelle entre deux appareils via les émulateurs Firebase (Auth + Firestore + règles de sécurité).
import { chromium, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const CFG = `const firebaseConfig = {\n  apiKey: "demo-key",\n  authDomain: "demo-lifeplanner.firebaseapp.com",\n  projectId: "demo-lifeplanner",\n  appId: "1:1:web:1",\n  emulatorHost: "127.0.0.1"\n};`;
const results = [];
const ok = (n, c, x = '') => { results.push(c); console.log(`${c ? '✅' : '❌'} ${n} ${x}`); };
const browser = await chromium.launch();
const errors = [];
async function device(name, dev) {
  const ctx = await browser.newContext({ ...dev, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('text=Synchronisation entre appareils');
  return { ctx, page };
}
async function connect(page, create) {
  await page.locator('textarea[placeholder*="firebaseConfig"]').fill(CFG);
  await page.click('text=Enregistrer la configuration');
  await page.fill('input[type=email]', 'anais@test.fr');
  await page.fill('input[type=password]', 'motdepasse123');
  await page.click(create ? 'text=Créer mon compte (1re fois)' : 'text=Se connecter');
  await page.waitForSelector('text=Connectée : anais@test.fr', { timeout: 15000 });
  await page.waitForSelector('text=À jour', { timeout: 20000 });
}
const sync = async (page) => { await page.goto(BASE + '#/settings'); await page.click('button:has-text("Synchroniser")'); await page.waitForTimeout(1500); await page.waitForSelector('text=À jour', { timeout: 15000 }); };
async function addTask(page, title) {
  await page.goto(BASE + '#/today');
  await page.locator('[data-testid=fab], [data-testid=fab-desktop]').locator('visible=true').first().click();
  await page.getByTestId('quick-input').fill(title);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
}

const A = await device('iPhone', devices['iPhone 13']);
// Données créées AVANT d'activer la synchro : doivent être envoyées aussi
await addTask(A.page, 'Tâche créée avant la synchro');
await A.page.goto(BASE + '#/settings');
await connect(A.page, true);
await addTask(A.page, 'Acheter des fleurs');
await sync(A.page);

const B = await device('Mac', { viewport: { width: 1440, height: 900 } });
await connect(B.page, false);
await B.page.goto(BASE + '#/today');
await B.page.waitForTimeout(500);
ok('Le Mac reçoit les tâches de l’iPhone', (await B.page.locator('[data-testid=task-item]:has-text("Acheter des fleurs")').count()) && (await B.page.locator('[data-testid=task-item]:has-text("Tâche créée avant la synchro")').count()));
ok('Catégories par défaut sans doublon', (await B.page.evaluate(async () => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction('categories').objectStore('categories').getAll(); t.onsuccess = () => r(t.result.filter((c) => !c.deleted).length); }; }))) === 9);

// Modifications hors ligne concurrentes sur la même tâche
await A.ctx.setOffline(true);
await B.ctx.setOffline(true);
await A.page.goto(BASE + '#/today');
await A.page.locator('[data-testid=task-item]:has-text("Acheter des fleurs")').click();
await A.page.getByTestId('task-title').fill('Acheter des pivoines');
await A.page.getByTestId('save-task').click();
await B.page.goto(BASE + '#/today');
await B.page.locator('[data-testid=task-item]:has-text("Acheter des fleurs") button[aria-label="Marquer comme faite"]').click();
await addTask(B.page, 'Créée hors ligne sur le Mac');
await A.page.waitForTimeout(500);
await A.ctx.setOffline(false);
await B.ctx.setOffline(false);
await sync(A.page);
await sync(B.page);
await sync(A.page);
for (const [n, d] of [['iPhone', A], ['Mac', B]]) {
  await d.page.goto(BASE + '#/today');
  await d.page.waitForTimeout(400);
  // Les tâches faites sont repliées sous « Voir ce qui est fait ou annulé »
  await d.page.locator('button:has-text("Voir ce qui est fait")').first().click().catch(() => {});
  await d.page.waitForTimeout(200);
  ok(`${n} : titre modifié (iPhone) ET coche (Mac) conservés`, await d.page.locator('[data-testid=task-item]:has-text("Acheter des pivoines") button[aria-label="Marquer comme non faite"]').count());
  ok(`${n} : tâche créée hors ligne présente`, await d.page.locator('[data-testid=task-item]:has-text("Créée hors ligne sur le Mac")').count());
}
// Suppression propagée
await A.page.locator('[data-testid=task-item]:has-text("Tâche créée avant la synchro")').click();
await A.page.locator('[role=dialog] button.btn-danger').click();
await A.page.locator('[role=dialog] button.btn-danger').click();
await sync(A.page);
await sync(B.page);
await B.page.goto(BASE + '#/today');
await B.page.waitForTimeout(400);
ok('Suppression propagée au Mac', !(await B.page.locator('[data-testid=task-item]:has-text("Tâche créée avant la synchro")').count()));

// Photo du jour : faite sur l'iPhone, retrouvée sur le Mac
await A.page.goto(BASE + '#/journal');
await A.page.waitForTimeout(400);
const png = Buffer.from(await A.page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; const g = c.getContext('2d'); for (let i = 0; i < 300; i++) { g.fillStyle = `hsl(${i * 23} 60% 50%)`; g.fillRect((i * 71) % 1600, (i * 43) % 1200, 120, 90); } return c.toDataURL('image/png').split(',')[1]; }), 'base64');
if (await A.page.getByTestId('day-more').count()) await A.page.getByTestId('day-more').click();
await A.page.getByTestId('photo-input').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: png });
await A.page.getByTestId('photo-preview').waitFor({ timeout: 8000 });
await sync(A.page);
await sync(B.page);
await B.page.goto(BASE + '#/journal');
await B.page.waitForTimeout(600);
ok('Photo du jour synchronisée sur le Mac', await B.page.getByTestId('photo-preview').count());

// Nouveautés du 29/11 : une pensée et un article de courses passent d'un appareil à l'autre, sans doublon de liste
await A.page.goto(BASE + '#/notes/thoughts');
await A.page.getByTestId('thought-input').fill('Pensée écrite sur l’iPhone');
await A.page.getByTestId('thought-save').click();
await A.page.goto(BASE + '#/notes/courses');
await A.page.getByTestId('grocery-new').fill('ban');
await A.page.getByTestId('suggest-gr-bananes').click();
await A.page.waitForTimeout(300);
await sync(A.page);
await sync(B.page);
await B.page.goto(BASE + '#/notes/thoughts');
await B.page.waitForTimeout(500);
ok('Random thought synchronisée sur le Mac', await B.page.locator('[data-testid=thought]:has-text("Pensée écrite sur l’iPhone")').count());
await B.page.goto(BASE + '#/notes/courses');
await B.page.waitForTimeout(500);
const gro = await B.page.evaluate(() => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction('groceries').objectStore('groceries').getAll(); t.onsuccess = () => r(t.result); }; }));
ok('Courses : article coché sur l’iPhone, à acheter sur le Mac, liste sans doublon', gro.find((g) => g.id === 'gr-bananes')?.need === true && new Set(gro.map((g) => g.name)).size === gro.length, `${gro.length} articles`);

// Même journée notée sur les deux appareils hors ligne : chacun coche une activité différente, les deux restent.
const readDay = (page) => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction('daylogs').objectStore('daylogs').getAll(); t.onsuccess = () => r(t.result); }; }));
async function tapTracker(page, skip) {
  await page.goto(BASE + '#/journal');
  await page.waitForTimeout(500);
  let btns = page.locator('[data-testid^="tracker-"]').locator('visible=true');
  if (!(await btns.count())) { await page.locator('[data-testid^="group-"]').first().click(); await page.waitForTimeout(300); btns = page.locator('[data-testid^="tracker-"]').locator('visible=true'); }
  const n = await btns.count();
  for (let i = 0; i < n; i++) {
    const id = (await btns.nth(i).getAttribute('data-testid')).slice(8);
    if (id === skip) continue;
    await btns.nth(i).click();
    await page.waitForTimeout(400);
    return id;
  }
}
await A.ctx.setOffline(true);
await B.ctx.setOffline(true);
const tA = await tapTracker(A.page);
const tB = await tapTracker(B.page, tA);
await A.ctx.setOffline(false);
await B.ctx.setOffline(false);
await sync(A.page);
await sync(B.page);
await sync(A.page);
for (const [n, d] of [['iPhone', A], ['Mac', B]]) {
  const logs = await readDay(d.page);
  const items = logs.flatMap((l) => (l.deleted ? [] : l.items.map((i) => i.trackerId)));
  ok(`${n} : même journée, activité de l’iPhone ET du Mac gardées`, tA && tB && items.includes(tA) && items.includes(tB), `${tA} + ${tB}`);
}

// Isolation : un autre compte ne voit rien
const C = await device('Intrus', devices['iPhone 13']);
await C.page.locator('textarea[placeholder*="firebaseConfig"]').fill(CFG);
await C.page.click('text=Enregistrer la configuration');
await C.page.fill('input[type=email]', 'autre@test.fr');
await C.page.fill('input[type=password]', 'motdepasse123');
await C.page.click('text=Créer mon compte (1re fois)');
await C.page.waitForSelector('text=À jour', { timeout: 20000 });
const leak = await C.page.evaluate(async () => {
  const fs = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js').catch(() => null);
  return fs ? 'n/a' : 'n/a';
});
await C.page.goto(BASE + '#/today');
ok("Un autre compte ne voit pas les données d'Anaïs", !(await C.page.locator('text=Acheter des pivoines').count()), leak);
await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
console.log('Erreurs JS :', errors.length ? errors : 'aucune');
