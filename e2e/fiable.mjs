// Version fiable : vue Jour, « Plus tard », tâches sans heure, rendez-vous et séjours déplacés puis annulés.
// Chromium en taille iPhone 13, données fictives, horloge fixée au lundi 30 novembre 2026 à 9 h (Paris).
import { chromium, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${c ? '' : x}`); };
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
let page = await ctx.newPage();
const watch = (p) => p.on('pageerror', (e) => errors.push(e.message));
watch(page);
await page.clock.install({ time: new Date('2026-11-30T09:00:00+01:00') });

const idb = (store) => page.evaluate((store) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction(store).objectStore(store).getAll(); t.onsuccess = () => r(t.result); }; }), store);
const get = async (store, id) => (await idb(store)).find((x) => x.id === id);
const put = (store, rec) => page.evaluate(([store, rec]) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const tx = q.result.transaction(store, 'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = r; }; }), [store, rec]);
const T = 1764000000000;
const task = (id, o) => ({ id, kind: 'task', title: id, priority: 'should', subtasks: [], status: 'todo', createdAt: T, updatedAt: T, ...o });
const item = (title) => page.locator(`[data-testid=task-item]:has-text("${title}"), [data-testid=planning-item]:has-text("${title}")`);
const undo = async () => { await page.locator('button:has-text("Annuler")').last().click(); await page.waitForTimeout(500); };

await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');

// ---------- 1. « Plus tard » depuis la vue Jour ----------
await put('tasks', task('kine', { title: 'Rappeler la kiné', date: '2026-11-30', time: '10:00' }));
await page.reload();
await page.waitForSelector('text=Rappeler la kiné');
await item('Rappeler la kiné').getByTestId('move-btn').click();
await page.getByTestId('move-later').click();
await page.waitForTimeout(500);
let k = await get('tasks', 'kine');
ok('Plus tard : la tâche n’a plus de date', k.date === undefined, JSON.stringify({ date: k.date, time: k.time }));
ok('Plus tard : ni heure', k.time === undefined, JSON.stringify({ time: k.time }));
ok('Plus tard : elle quitte la journée', (await item('Rappeler la kiné').count()) === 0);
await page.goto(BASE + '#/calendar/inbox');
await page.waitForTimeout(500);
ok('Plus tard : elle apparaît dans la liste « Plus tard »', (await item('Rappeler la kiné').count()) === 1);
await page.reload();
await page.waitForTimeout(800);
ok('Plus tard : elle y reste après réouverture', (await item('Rappeler la kiné').count()) === 1 && (await get('tasks', 'kine')).date === undefined);

// Annuler juste après : date ET heure reviennent
await put('tasks', task('kine2', { title: 'Rappeler le dentiste', date: '2026-11-30', time: '11:30' }));
await page.goto(BASE + '#/today');
await page.reload();
await page.waitForSelector('text=Rappeler le dentiste');
await item('Rappeler le dentiste').getByTestId('move-btn').click();
await page.getByTestId('move-later').click();
await page.waitForTimeout(400);
await undo();
k = await get('tasks', 'kine2');
ok('Plus tard puis « Annuler » : date et heure d’origine', k.date === '2026-11-30' && k.time === '11:30', JSON.stringify({ date: k.date, time: k.time }));
ok('Plus tard puis « Annuler » : de retour dans la journée', (await item('Rappeler le dentiste').count()) === 1);

// ---------- 2. Tâche sans heure, passage au lendemain, app fermée plusieurs jours ----------
await page.getByTestId('fab').click();
await page.getByTestId('quick-input').fill('Rappeler Inès aujourd’hui');
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
let ines = (await idb('tasks')).find((t) => t.title.startsWith('Rappeler Inès'));
ok('Tâche sans heure : prévue aujourd’hui, sans créneau inventé', ines?.date === '2026-11-30' && !ines.time, JSON.stringify(ines));
ok('Tâche sans heure : visible dans ma journée', (await item('Rappeler Inès').count()) === 1);
// Série quotidienne et hebdomadaire, ratées pendant l'absence
await put('tasks', task('vit', { title: 'Vitamines', date: '2026-11-01', recurrence: { freq: 'daily', interval: 1 } }));
await put('tasks', task('menage', { title: 'Ménage', date: '2026-11-07', recurrence: { freq: 'weekly', interval: 1, byWeekday: [6] } }));
await page.reload();
await page.waitForTimeout(800);
await page.close();
// L'app reste fermée du lundi au jeudi 3 décembre
page = await ctx.newPage();
watch(page);
await page.clock.install({ time: new Date('2026-12-03T08:30:00+01:00') });
await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');
await page.waitForTimeout(800);
ines = (await idb('tasks')).filter((t) => t.title.startsWith('Rappeler Inès') && !t.deleted);
ok('Trois jours fermée : la tâche est sur jeudi, une seule fois, toujours sans heure', ines.length === 1 && ines[0].date === '2026-12-03' && !ines[0].time, JSON.stringify(ines.map((t) => [t.date, t.time])));
ok('Trois jours fermée : affichée une seule fois dans la journée', (await item('Rappeler Inès').count()) === 1);
ok('Série quotidienne ratée : une seule « Vitamines » aujourd’hui', (await item('Vitamines').count()) === 1, String(await item('Vitamines').count()));
ok('Série hebdo : « Ménage » de samedi pas recopiée en double', (await item('Ménage').count()) <= 1, String(await item('Ménage').count()));
await page.reload();
await page.waitForTimeout(800);
ok('Réouverture le même jour : toujours aucun doublon', (await item('Rappeler Inès').count()) === 1 && (await item('Vitamines').count()) === 1);

// ---------- 3. Rendez-vous passés : les quatre actions depuis la vue Jour ----------
const ev = (id, title, date, time, o = {}) => task(id, { kind: 'event', title, date, time, ...o });
await put('tasks', ev('ev-ok', 'Dîner au restaurant avec Léa', '2026-12-02', '20:00'));
await put('tasks', ev('ev-cancel', 'Coiffeur', '2026-12-02', '11:00'));
await put('tasks', ev('ev-noshow', 'Yoga', '2026-12-01', '19:00'));
await put('tasks', ev('ev-moved', 'Banque', '2026-12-01', '10:00'));
await page.reload();
await page.waitForTimeout(900);
const outcomeOf = async (id) => (await get('tasks', id))?.outcome;
await page.locator(`[data-testid=task-item]:has-text("Dîner au restaurant") [data-testid=outcome-happened]`).click();
await page.waitForTimeout(500);
ok('« A eu lieu » : enregistré', (await outcomeOf('ev-ok')) === 'happened');
let log = await get('daylogs', '2026-12-02');
ok('« A eu lieu » : le restaurant rejoint le journal du 2 décembre', !!log?.items.some((i) => i.fromEvent === 'ev-ok'), JSON.stringify(log?.items));
await page.locator(`[data-testid=task-item]:has-text("Coiffeur") [data-testid=outcome-cancelled]`).click();
await page.waitForTimeout(400);
ok('« Annulé » : enregistré', (await outcomeOf('ev-cancel')) === 'cancelled');
await page.locator(`[data-testid=task-item]:has-text("Yoga") [data-testid=outcome-noshow]`).click();
await page.waitForTimeout(400);
ok('« Pas pu y aller » : enregistré', (await outcomeOf('ev-noshow')) === 'noshow');
await page.locator(`[data-testid=task-item]:has-text("Banque") [data-testid=outcome-moved]`).click();
await page.getByTestId('move-date').fill('2026-12-07');
await page.getByTestId('move-time').fill('09:30');
await page.getByTestId('move-save').click();
await page.waitForTimeout(500);
let b = await get('tasks', 'ev-moved');
ok('« Déplacé » : nouvelle date et heure, à confirmer', b.date === '2026-12-07' && b.time === '09:30' && !b.outcome && b.originalDate === '2026-12-01', JSON.stringify(b));
ok('« Déplacé » : la question « ça s’est passé ? » disparaît', (await page.locator(`[data-testid=task-item]:has-text("Banque") [data-testid=ask-outcome]`).count()) === 0);

// ---------- 4. RDV mardi 14 h → jeudi 16 h ----------
await page.close();
page = await ctx.newPage();
watch(page);
await page.clock.install({ time: new Date('2026-11-30T09:00:00+01:00') });
await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');
await put('tasks', ev('ev-osteo', 'Ostéopathe', '2026-12-01', '14:00', { duration: 60, categoryId: 'cat-sante' }));
await page.goto(BASE + '#/calendar/day');
await page.reload();
await page.waitForTimeout(600);
await page.getByRole('button', { name: /suivant/i }).first().click().catch(() => {});
await page.waitForTimeout(400);
const dayTitle = await page.locator('h1, h2').first().textContent();
ok('Vue Jour : mardi 1er décembre affiché', /mardi 1/i.test(dayTitle), dayTitle);
await page.getByRole('button', { name: 'Liste', exact: true }).click();
await page.waitForTimeout(300);
await item('Ostéopathe').first().getByTestId('move-btn').click();
await page.getByTestId('move-date').fill('2026-12-03');
await page.getByTestId('move-time').fill('16:00');
await page.getByTestId('move-save').click();
await page.waitForTimeout(600);
let o = await get('tasks', 'ev-osteo');
ok('RDV déplacé : jeudi 3 à 16 h, date d’origine gardée, à confirmer', o.date === '2026-12-03' && o.time === '16:00' && o.originalDate === '2026-12-01' && !o.outcome, JSON.stringify(o));
ok('RDV déplacé : mardi se libère dans la vue Jour', (await item('Ostéopathe').count()) === 0);
await page.getByRole('button', { name: 'Semaine', exact: true }).click();
await page.waitForTimeout(400);
const weekDays = page.locator('[data-testid=week-day]');
ok('Semaine : rien mardi', (await weekDays.nth(1).locator('text=Ostéopathe').count()) === 0);
ok('Semaine : jeudi à 16:00', (await weekDays.nth(3).locator('text=Ostéopathe').count()) === 1 && (await weekDays.nth(3).textContent()).includes('16:00'));
await page.goto(BASE + '#/today');
await page.waitForTimeout(400);
ok('Accueil : pas de « ça s’est passé ? » pour un RDV futur', (await page.locator('[data-testid=to-confirm]:has-text("Ostéopathe")').count()) === 0);
// Jeudi soir : il est à confirmer à sa nouvelle date
await page.close();
page = await ctx.newPage();
watch(page);
await page.clock.install({ time: new Date('2026-12-03T19:00:00+01:00') });
await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');
await page.waitForTimeout(600);
ok('Jeudi 19 h : « Ostéopathe » à confirmer (16:00)', (await page.locator(`[data-testid=task-item]:has-text("Ostéopathe") [data-testid=ask-outcome]`).count()) === 1);
log = await get('daylogs', '2026-12-01');
ok('Journal : rien n’a été inscrit mardi', !log?.items?.some((i) => i.fromEvent === 'ev-osteo'));

// ---------- 5. Séjour de 3 jours déjà confirmé, déplacé puis « Annuler » ----------
await put('tasks', ev('stay', 'Week-end à Lisbonne', '2026-11-20', '09:00', { endDate: '2026-11-22', categoryId: 'cat-voyages', outcome: 'happened', outcomeAt: T }));
for (const d of ['2026-11-20', '2026-11-21', '2026-11-22']) await put('daylogs', { id: d, date: d, items: [{ trackerId: 'tr-voyage', fromEvent: 'stay' }], createdAt: T, updatedAt: T });
await page.goto(BASE + '#/calendar/upcoming');
await page.reload();
await page.waitForTimeout(700);
const stayDays = async () => (await idb('daylogs')).filter((l) => l.items?.some((i) => i.fromEvent === 'stay')).map((l) => l.date).sort();
// Déplacé (date passée corrigée : du 25 au 27)
// L'action passe par l'interface : vue Jour du 20 novembre, bouton Déplacer.
await page.goto(BASE + '#/calendar/day');
await page.waitForTimeout(400);
for (let i = 0; i < 13; i++) await page.getByRole('button', { name: /précédent/i }).first().click();
await page.waitForTimeout(400);
const t20 = await page.locator('h1, h2').first().textContent();
ok('Vue Jour : vendredi 20 novembre', /vendredi 20/i.test(t20), t20);
await page.getByRole('button', { name: 'Liste', exact: true }).click();
await page.waitForTimeout(300);
// Un séjour confirmé se déplace depuis sa fiche (le bouton « Déplacer » est réservé à ce qui n'a pas encore eu lieu).
const editStayDate = async (d) => {
  await item('Lisbonne').first().click();
  await page.waitForSelector('[data-testid=task-title]');
  await page.locator('input[aria-label="Date"]').fill(d);
  await page.getByTestId('save-task').click();
  await page.waitForTimeout(700);
};
await editStayDate('2026-11-25');
let s = await get('tasks', 'stay');
ok('Séjour corrigé au 25 (passé) : 25 → 27, toujours « a eu lieu »', s.date === '2026-11-25' && s.endDate === '2026-11-27' && s.outcome === 'happened', JSON.stringify(s));
ok('Séjour corrigé : le journal suit (25, 26, 27), plus rien les 20-22', JSON.stringify(await stayDays()) === JSON.stringify(['2026-11-25', '2026-11-26', '2026-11-27']), JSON.stringify(await stayDays()));
// Remis au 20 depuis la vue du 25
for (let i = 0; i < 5; i++) await page.getByRole('button', { name: /suivant/i }).first().click();
await page.waitForTimeout(300);
await editStayDate('2026-11-20');
ok('Remis au 20 : journal 20, 21, 22 seulement (aucune trace les 25-27)', JSON.stringify(await stayDays()) === JSON.stringify(['2026-11-20', '2026-11-21', '2026-11-22']), JSON.stringify(await stayDays()));
for (let i = 0; i < 5; i++) await page.getByRole('button', { name: /précédent/i }).first().click();
await page.waitForTimeout(300);
await editStayDate('2026-12-11');
s = await get('tasks', 'stay');
ok('Séjour reporté au 11-13 décembre : à confirmer, journal vidé', s.date === '2026-12-11' && s.endDate === '2026-12-13' && !s.outcome && (await stayDays()).length === 0, JSON.stringify([s.outcome, await stayDays()]));

// Mac : glisser un séjour confirmé dans la semaine, puis « Annuler »
await page.close();
const mac = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
page = await mac.newPage();
watch(page);
await page.clock.install({ time: new Date('2026-11-30T09:00:00+01:00') });
await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');
await put('tasks', ev('stay2', 'Week-end à Porto', '2026-11-20', '09:00', { endDate: '2026-11-22', categoryId: 'cat-voyages', outcome: 'happened', outcomeAt: T }));
for (const d of ['2026-11-20', '2026-11-21', '2026-11-22']) await put('daylogs', { id: d, date: d, items: [{ trackerId: 'tr-voyage', fromEvent: 'stay2' }], createdAt: T, updatedAt: T });
const portoDays = async () => (await idb('daylogs')).filter((l) => l.items?.some((i) => i.fromEvent === 'stay2')).map((l) => l.date).sort();
await page.goto(BASE + '#/calendar');
await page.reload();
await page.waitForTimeout(600);
await page.getByRole('button', { name: /précédent/i }).first().click(); // semaine du 23
await page.getByRole('button', { name: /précédent/i }).first().click(); // semaine du 16
await page.waitForTimeout(400);
// Glisser-déposer du vendredi 20 au mardi 24 (semaine suivante impossible en un geste : on dépose sur dimanche 22 → 22-24)
const src = page.locator('[data-testid=week-day]').nth(4).locator('[data-testid=planning-item]:has-text("Porto")').first();
const dst = page.locator('[data-testid=week-day]').nth(6);
await src.dragTo(dst);
await page.waitForTimeout(800);
let p2 = await get('tasks', 'stay2');
ok('Mac, glisser : séjour 22 → 24, confirmé, journal 22-24', p2.date === '2026-11-22' && p2.endDate === '2026-11-24' && p2.outcome === 'happened' && JSON.stringify(await portoDays()) === JSON.stringify(['2026-11-22', '2026-11-23', '2026-11-24']), JSON.stringify([p2.date, p2.endDate, p2.outcome, await portoDays()]));
await undo();
p2 = await get('tasks', 'stay2');
ok('Mac, « Annuler » : séjour 20 → 22, journal 20-22 sans trace les 23-24', p2.date === '2026-11-20' && p2.endDate === '2026-11-22' && JSON.stringify(await portoDays()) === JSON.stringify(['2026-11-20', '2026-11-21', '2026-11-22']), JSON.stringify([p2.date, await portoDays()]));

// ---------- 6. « Rapidement » reportée 5 fois : trois choix au lieu d'une bascule silencieuse ----------
await page.close();
page = await ctx.newPage();
watch(page);
await page.clock.install({ time: new Date('2026-11-30T09:00:00+01:00') });
await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');
await put('tasks', task('lunettes', { title: 'Commander les lunettes', date: '2026-11-29', postponeCount: 4, originalDate: '2026-11-24' }));
await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const tx = q.result.transaction('meta', 'readwrite'); tx.objectStore('meta').put({ key: 'lastRollover', value: '2026-11-29' }); tx.oncomplete = r; }; }));
await page.reload();
await page.waitForTimeout(1000);
let l = await get('tasks', 'lunettes');
ok('5e report : la tâche reste aujourd’hui, toujours « rapidement »', l.date === '2026-11-30' && l.priority === 'should' && l.postponeCount === 5, JSON.stringify(l));
const stuckBox = item('Commander les lunettes').getByTestId('stuck');
ok('5e report : « Garder pour demain », « Choisir une date », « Ranger dans Plus tard »', (await stuckBox.locator('button').allTextContents()).join('|') === 'Garder pour demain|Choisir une date|Ranger dans Plus tard', (await stuckBox.locator('button').allTextContents()).join('|'));
await stuckBox.getByTestId('stuck-tomorrow').click();
await page.waitForTimeout(500);
l = await get('tasks', 'lunettes');
ok('« Garder pour demain » : prévue mardi 1er décembre', l.date === '2026-12-01', JSON.stringify(l.date));
await undo();
ok('« Annuler » : de retour aujourd’hui', (await get('tasks', 'lunettes')).date === '2026-11-30');

console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
if (errors.length) console.log('Erreurs JS :', errors);
await browser.close();
process.exit(results.every(Boolean) && !errors.length ? 0 : 1);
