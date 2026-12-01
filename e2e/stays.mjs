// Séjours et voyages sur plusieurs jours : « Arrivée Lyna », elle reste 3 jours.
import { chromium, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${x}`); };
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.clock.install({ time: new Date('2026-11-27T09:00:00+01:00') });

await page.goto(BASE + '#/calendar/upcoming');
await page.waitForTimeout(800);
ok('Agenda « À venir » : les voyages en premier', (await page.getByText('Voyages et séjours').count()) === 1);
await page.getByTestId('add-stay').click();
await page.getByRole('button', { name: 'On vient chez moi' }).click();
await page.getByTestId('stay-title').fill('Arrivée Lyna');
ok('Fiche courte : 3 jours proposés d’office (27 → 29)', (await page.getByTestId('stay-to').inputValue()) === '2026-11-29');
await page.getByTestId('stay-time').fill('18:30');
await page.getByTestId('stay-save').click();
await page.waitForTimeout(600);
const panel = await page.getByTestId('upcoming-stays').textContent();
ok('À venir : Lyna, chez moi, 3 jours', panel.includes('Arrivée Lyna') && panel.includes('3 jours') && panel.includes('chez moi'), panel);

await page.getByRole('button', { name: 'Semaine', exact: true }).click();
await page.waitForTimeout(300);
const days = await page.locator('[data-testid=week-day]:has-text("Arrivée Lyna")').count();
ok('Semaine : le séjour sur chacun des 3 jours', days === 3, String(days));

// Le « + » comprend un voyage écrit en toutes lettres
await page.getByTestId('fab').click();
await page.getByTestId('quick-input').fill('Chez maman du 4 au 6 décembre');
ok('« + » : « séjour du vendredi 4 décembre au dimanche 6 décembre » compris', (await page.locator('[role=dialog]').textContent()).includes('séjour du vendredi 4 décembre au dimanche 6 décembre'));
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
const maman = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction('tasks').objectStore('tasks').getAll(); t.onsuccess = () => r(t.result.find((x) => x.title === 'Chez maman')); }; }));
ok('« + » : voyage chez maman enregistré du 4 au 6, rangé en voyage', maman?.kind === 'event' && maman.date === '2026-12-04' && maman.endDate === '2026-12-06' && maman.categoryId === 'cat-voyages', JSON.stringify(maman));

// Aujourd'hui : jour 1, avec l'heure d'arrivée
await page.goto(BASE + '#/today');
await page.waitForTimeout(700);
const item = page.locator('[data-testid=planning-item]:has-text("Arrivée Lyna")').first();
const t1 = await item.textContent();
ok('Accueil, 1er jour : « jour 1 sur 3 » et l’arrivée à 18:30', t1.includes('jour 1 sur 3') && t1.includes('18:30'), t1);

// Le lendemain : toujours là, sans heure, et pas de « Ça s'est passé ? »
await page.clock.setFixedTime(new Date('2026-11-28T23:00:00+01:00'));
await page.reload();
await page.waitForTimeout(700);
const t2 = await page.locator('[data-testid=planning-item]:has-text("Arrivée Lyna")').first().textContent();
ok('Accueil, 2e jour : « jour 2 sur 3 », sans l’heure d’arrivée', t2.includes('jour 2 sur 3') && !t2.includes('18:30'), t2);
ok('Pas de question « a eu lieu ? » pendant le séjour', (await page.locator('[data-testid=planning-item]:has-text("Arrivée Lyna") [data-testid^=outcome]').count()) === 0);

// Déplacer le séjour : tout le séjour suit
await page.locator('[data-testid=planning-item]:has-text("Arrivée Lyna")').first().click();
await page.waitForTimeout(300);
await page.locator('input[aria-label=Date]').fill('2026-12-04');
await page.getByTestId('save-task').click();
await page.waitForTimeout(500);
const rec = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction('tasks').objectStore('tasks').getAll(); t.onsuccess = () => r(t.result.filter((x) => x.title === 'Arrivée Lyna')); }; }));
ok('Une seule fiche pour tout le séjour', rec.length === 1);
ok('Changer le 1er jour déplace tout le séjour (4 → 6 décembre)', rec[0]?.date === '2026-12-04' && rec[0]?.endDate === '2026-12-06', JSON.stringify({ date: rec[0]?.date, end: rec[0]?.endDate }));

ok('Aucune erreur dans la page', errors.length === 0, errors.join(' | '));
await browser.close();
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length}`);
process.exit(pass === results.length ? 0 : 1);
