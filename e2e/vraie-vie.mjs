// Budget, journal, statistiques et projets « dans la vraie vie » : Chromium taille iPhone 13, données fictives,
// horloge fixée au lundi 30 novembre 2026 à 9 h (Paris).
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
const put = (store, rec) => page.evaluate(([store, rec]) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const tx = q.result.transaction(store, 'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = r; }; }), [store, rec]);
const norm = (s) => (s || '').replace(/ | /g, ' ');
const T = 1764000000000;

await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=task-board]');

// ---------- Budget : plafond 100 €, 70 € + 50 € ----------
await page.goto(BASE + '#/budget');
await page.getByRole('button', { name: 'Plus', exact: true }).click();
await page.getByTestId('limit-bc-restaurants').fill('100');
await page.getByTestId('limit-bc-restaurants').blur();
await page.waitForTimeout(400);
const addExpense = async (amount, note) => {
  await page.getByRole('button', { name: 'Variables', exact: true }).click();
  await page.getByRole('button', { name: 'Dépense', exact: true }).click();
  await page.getByLabel('Montant').fill(amount);
  await page.locator('[role=dialog] button:has-text("Restaurants")').click();
  await page.locator('[role=dialog] input[placeholder="Facultatif"]').fill(note);
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await page.waitForTimeout(400);
};
await addExpense('70', 'Anniversaire Léa');
await addExpense('50', 'Sushis');
await page.getByRole('button', { name: 'Plus', exact: true }).click();
await page.waitForTimeout(300);
let txt = norm(await page.getByTestId('cat-bc-restaurants-text').textContent());
ok('Budget : 120 €, 120 %, dépassé de 20 €', txt.includes('dépensé 120,00 €') && txt.includes('120 %') && txt.includes('dépassé de 20,00 €'), txt);
await page.getByRole('button', { name: 'Aperçu', exact: true }).click();
await page.waitForTimeout(300);
const alerts = norm(await page.getByTestId('budget-alerts').textContent().catch(() => ''));
ok('Aperçu : « dépassé ton budget restaurants de 20 € »', alerts.includes('dépassé ton budget restaurants de 20,00 €'), alerts);
// Corriger 50 € → 20 €
await page.getByRole('button', { name: 'Variables', exact: true }).click();
await page.locator('button:has-text("Sushis")').click();
await page.waitForFunction(() => document.querySelector('[aria-label=Montant]')?.value === '50');
await page.getByLabel('Montant').fill('20');
await page.getByRole('button', { name: 'Enregistrer' }).click();
await page.waitForTimeout(400);
await page.getByRole('button', { name: 'Plus', exact: true }).click();
await page.waitForTimeout(300);
txt = norm(await page.getByTestId('cat-bc-restaurants-text').textContent());
ok('Correction 50 → 20 : 90 € sur 100 €, reste 10 €', txt.includes('90,00 € sur 100,00 €') && txt.includes('reste 10,00 €'), txt);
// Suppression puis Annuler
await page.getByRole('button', { name: 'Variables', exact: true }).click();
await page.locator('button:has-text("Sushis")').click();
await page.waitForTimeout(300);
await page.getByRole('button', { name: /Supprimer/ }).click();
await page.waitForTimeout(200);
await page.getByRole('button', { name: 'Confirmer ?' }).click();
await page.waitForTimeout(400);
ok('Suppression : total variables 70 €', norm(await page.locator('text=/Dépenses variables ·/').textContent()).includes('70,00 €'));
await page.locator('button:has-text("Annuler")').last().click();
await page.waitForTimeout(400);
ok('« Annuler » la suppression : 90 €', norm(await page.locator('text=/Dépenses variables ·/').textContent()).includes('90,00 €'));
// Mois suivant : rien dépensé, le plafond suit, décembre ne reprend pas novembre
await page.getByRole('button', { name: 'Mois suivant' }).click();
await page.waitForTimeout(300);
ok('Changement de mois : décembre à 0 €', norm(await page.locator('text=/Dépenses variables ·/').textContent()).includes('0,00 €'));
await page.getByRole('button', { name: 'Plus', exact: true }).click();
await page.waitForTimeout(300);
ok('Décembre : le plafond de 100 € est repris', (await page.getByTestId('limit-bc-restaurants').inputValue()) === '100');
await page.getByRole('button', { name: 'Mois précédent' }).click();

// Prélèvement récurrent : loyer mensuel, compté une fois par mois
await put('fixedExpenses', { id: 'fx-loyer', label: 'Loyer', amount: 750, date: '2026-01-05', frequency: 'monthly', active: true, budgetCategoryId: 'bc-logement', createdAt: T, updatedAt: T });
await page.reload();
await page.waitForTimeout(600);
await page.getByRole('button', { name: 'Fixes', exact: true }).click();
await page.waitForTimeout(300);
ok('Prélèvement mensuel : le loyer apparaît une seule fois en novembre', (await page.locator('[data-testid=payment-row]:has-text("Loyer")').count()) === 1, String(await page.locator('[data-testid=payment-row]:has-text("Loyer")').count()));

// ---------- Journal : dépense saisie depuis le journal, comptée une fois ----------
await page.goto(BASE + '#/journal');
await page.waitForTimeout(800);
const openGroups = page.locator('[data-testid=journal-group]');
const chip = (name) => page.locator(`button:has-text("${name}")`).first();
await chip('Dîner').click();
await page.waitForTimeout(400);
const panel = page.getByTestId('item-panel');
ok('Dîner : on peut dire avec qui (champ facultatif)', (await panel.locator('text=/avec qui|Avec qui/i').count()) > 0, norm(await panel.textContent().catch(() => '')).slice(0, 200));
await page.getByTestId('item-amount').fill('35');
await page.getByTestId('item-amount').blur();
await page.waitForTimeout(500);
let ex = (await idb('expenses')).filter((e) => !e.deleted && e.journal);
ok('Dîner sans personne : enregistré, dépense de 35 € créée une fois', ex.length === 1 && ex[0].amount === 35, JSON.stringify(ex));
await page.getByTestId('item-amount').fill('38');
await page.getByTestId('item-amount').blur();
await page.waitForTimeout(500);
ex = (await idb('expenses')).filter((e) => !e.deleted && e.journal);
ok('Montant corrigé dans le journal : toujours une seule dépense (38 €)', ex.length === 1 && ex[0].amount === 38, JSON.stringify(ex.map((e) => e.amount)));
await page.goto(BASE + '#/budget');
await page.getByRole('button', { name: 'Variables', exact: true }).click();
await page.waitForTimeout(300);
ok('Budget : la dépense du journal y figure une seule fois', norm(await page.locator('text=/Dépenses variables ·/').textContent()).includes('128,00 €'), norm(await page.locator('text=/Dépenses variables ·/').textContent()));

// SPM : pas de « avec qui »
await page.goto(BASE + '#/journal');
await page.waitForTimeout(600);
const cycle = page.locator('[data-testid=journal-group]:has-text("Cycle")');
if (await cycle.count()) await cycle.locator('button').first().click().catch(() => {});
await page.waitForTimeout(300);
const spm = page.locator('button:has-text("SPM")').first();
if (await spm.count()) {
  await spm.click();
  await page.waitForTimeout(400);
  ok('SPM : pas de champ « avec qui »', (await page.getByTestId('item-panel').locator('text=/avec qui/i').count()) === 0);
  await page.getByTestId('with-done').click(); // les détails s'ouvrent dans une feuille : on la ferme
} else ok('SPM : activité trouvée dans le journal', false, 'bouton SPM introuvable');
// HENDAYE et note libre
await page.getByTestId('feeling-hendaye').click().catch(() => {});
await page.waitForTimeout(400);
let log = (await idb('daylogs')).find((l) => l.id === '2026-11-30');
ok('HENDAYE : enregistré comme état du jour', !!log?.feelings?.some((f) => f.id === 'hendaye'), JSON.stringify(log?.feelings));

// ---------- Statistiques : 3 restos sur le mois ----------
for (const [d, tr] of [['2026-11-03', 'tr-diner'], ['2026-11-10', 'tr-diner'], ['2026-11-12', 'tr-cinema'], ['2026-11-18', 'tr-apero']])
  await put('daylogs', { id: d, date: d, items: [{ trackerId: tr }], createdAt: T, updatedAt: T });
await page.goto(BASE + '#/journal/stats');
await page.reload();
await page.waitForTimeout(1000);
await page.getByRole('button', { name: 'Ma vie', exact: true }).click().catch(() => {});
await page.waitForTimeout(600);
const dinerRow = norm(await page.getByTestId('outing-type-tr-diner').textContent().catch(() => ''));
ok('Stats : « Resto / dîner 3 » ce mois-ci (nombre, pas pourcentage)', /dîner\s*3$/.test(dinerRow.trim()), dinerRow);
const total = norm(await page.getByTestId('outings-total').textContent().catch(() => ''));
ok('Stats : 5 sorties au total (dénominateur visible)', total.trim() === '5', total);
ok('Stats : pas de durée de sommeil inventée', (await page.getByTestId('sleep-duration').count()) === 0);

// ---------- Projet « Déménagement » en mars 2027 sans jour ----------
await page.goto(BASE + '#/projects');
await page.waitForTimeout(500);
await page.getByRole('button', { name: /Nouveau|Projet/ }).first().click();
await page.waitForTimeout(400);
await page.locator('[role=dialog] input').first().fill('Déménagement');
await page.getByTestId('project-month-toggle').click();
await page.getByRole('button', { name: 'Année suivante' }).click();
await page.locator('[data-testid=project-month] button:has-text("mars")').click();
await page.locator('[role=dialog] button:has-text("Enregistrer"), [role=dialog] button:has-text("Créer")').last().click();
await page.waitForTimeout(500);
let pj = (await idb('projects')).find((p) => p.title === 'Déménagement' && !p.deleted);
ok('Projet créé : mars 2027, sans jour', pj?.targetMonth === '2027-03' && !pj.startDate && !pj.dueDate, JSON.stringify(pj));
await page.close();
page = await ctx.newPage();
watch(page);
await page.clock.install({ time: new Date('2026-11-30T09:00:00+01:00') });
await page.goto(BASE + '#/calendar/upcoming');
await page.waitForTimeout(800);
ok('Après réouverture : visible dans l’agenda (À venir)', (await page.locator('text=Déménagement').count()) > 0);
await page.goto(BASE + '#/projects/' + pj.id);
await page.waitForTimeout(600);
await page.getByRole('button', { name: /Modifier/ }).first().click();
await page.waitForTimeout(300);
await page.getByTestId('project-month-toggle').click();
await page.locator('[data-testid=project-month] button:has-text("avr")').click();
await page.locator('[role=dialog] button:has-text("Enregistrer")').last().click();
await page.waitForTimeout(500);
pj = (await idb('projects')).find((p) => p.id === pj.id);
const fake = (await idb('tasks')).filter((t) => !t.deleted && /Déménagement/.test(t.title));
ok('Déplacé en avril 2027 : toujours un projet au mois', pj.targetMonth === '2027-04' && !pj.startDate && !pj.dueDate, JSON.stringify(pj));
ok('Aucun rendez-vous fictif le 1er mars ou le 1er avril', fake.length === 0 && !(await idb('tasks')).some((t) => !t.deleted && ['2027-03-01', '2027-04-01'].includes(t.date)), JSON.stringify(fake));

console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
if (errors.length) console.log('Erreurs JS :', errors);
await browser.close();
process.exit(results.every(Boolean) && !errors.length ? 0 : 1);
