// Petit écran (iPhone SE, 375×667) : les fenêtres de saisie gardent « Enregistrer » visible,
// y compris quand la hauteur utile tombe à 407 px (clavier simulé en réduisant la fenêtre). Chromium uniquement :
// le clavier réel d'iOS ne se simule pas ici (voir la vérification manuelle).
import { chromium, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${c ? '' : x}`); };
const browser = await chromium.launch();
for (const h of [667, 407]) {
  const ctx = await browser.newContext({ ...devices['iPhone SE'], viewport: { width: 375, height: h }, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-11-30T09:00:00+01:00') });
  await page.goto(BASE + '#/today');
  await page.waitForSelector('[data-testid=task-board]');
  const inView = async (loc) => { await page.waitForTimeout(700); const b = await loc.boundingBox(); return !!b && b.y >= 0 && b.y + b.height <= h; };
  const label = `hauteur ${h}px`;
  // Nouvelle tâche (fiche complète)
  await page.getByTestId('fab').click();
  await page.getByTestId('quick-input').fill('Rappeler la kiné');
  ok(`${label} · ajout rapide : champ visible (validation par la touche Entrée du clavier)`, await inView(page.getByTestId('quick-input')));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.locator('[data-testid=task-item]:has-text("Rappeler la kiné")').click();
  await page.waitForSelector('[data-testid=save-task]');
  await page.getByTestId('task-title').focus();
  ok(`${label} · fiche tâche : « Enregistrer » visible`, await inView(page.getByTestId('save-task')));
  await page.getByTestId('save-task').click();
  await page.waitForTimeout(300);
  // Déplacer
  await page.locator('[data-testid=task-item]:has-text("Rappeler la kiné")').getByTestId('move-btn').click();
  ok(`${label} · Déplacer : bouton visible`, await inView(page.getByTestId('move-save')));
  ok(`${label} · Déplacer : « Plus tard » atteignable`, (await page.getByTestId('move-later').count()) === 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  // Dépense
  await page.goto(BASE + '#/budget');
  await page.getByRole('button', { name: 'Variables', exact: true }).click();
  await page.getByRole('button', { name: 'Dépense', exact: true }).click();
  await page.getByLabel('Montant').focus();
  const save = page.locator('[role=dialog]').getByRole('button', { name: 'Enregistrer' });
  ok(`${label} · dépense : « Enregistrer » visible`, await inView(save));
  await page.screenshot({ path: `e2e/shots/debug-se-${h}-depense.png` });
  await ctx.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
