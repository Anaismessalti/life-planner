// Les 3 boîtes de priorité (urgent / rapide / peut attendre) dans les 3 thèmes. Usage : node e2e/priorites.mjs [dossier]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:4173/';
const OUT = process.argv[2] || 'e2e/shots/priorites';
mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${c ? '' : x}`); };
const browser = await chromium.launch();
const errors = [];
for (const theme of ['light', 'dark', 'framboise']) {
  const name = { light: 'ivoire', dark: 'velours', framboise: 'framboise' }[theme];
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-11-25T09:00:00+01:00') });
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('text=Sauvegardes et export');
  await page.locator('input[type=file][accept*=json]').setInputFiles('e2e/demo-backup.json');
  await page.getByTestId('restore-go').click();
  await page.waitForTimeout(800);
  await page.evaluate((t) => localStorage.setItem('theme', t), theme);
  await page.goto(BASE + '#/today');
  await page.reload();
  await page.waitForSelector('[data-testid=day-agenda]');
  await page.waitForTimeout(900);
  const todo = page.getByTestId('day-agenda');
  await todo.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, (document.querySelector('[data-testid=day-agenda]').getBoundingClientRect().top) - 150));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${name}-today.png` });
  const hide = await page.addStyleTag({ content: '.fixed{visibility:hidden!important}' });
  await todo.screenshot({ path: `${OUT}/${name}-rubriques.png` });
  await hide.evaluate((n) => n.remove());
  const order = await page.locator('[data-testid^=agenda-prio-]').evaluateAll((els) => els.map((e) => e.dataset.testid));
  ok(`${name} : ordre urgent → rapide → peut attendre`, order.join() === 'agenda-prio-must,agenda-prio-should,agenda-prio-could', order.join());
  ok(`${name} : libellé « Peut attendre »`, (await page.getByTestId('agenda-prio-could').innerText()).toLowerCase().includes('peut attendre'));
  ok(`${name} : l'agenda d'abord, puis les trois boîtes de tâches, sans mélange`, await page.evaluate(() => {
    const a = document.querySelector('[data-testid=agenda-card]'), b = document.querySelector('[data-testid=task-board]');
    return !!a && !!b && a.getBoundingClientRect().bottom <= b.getBoundingClientRect().top && !a.querySelector('[data-testid=task-item]');
  }));
  const look = await page.evaluate(() => ['must', 'should', 'could'].map((p) => {
    const h = document.querySelector(`[data-testid=prio-head-${p}]`); const b = h.querySelector('.prio-badge'); const cs = getComputedStyle(b);
    return { bg: cs.backgroundColor, dashed: cs.borderStyle === 'dashed', icon: !!b.querySelector('svg'), hint: !!h.querySelector('.prio-hint')?.textContent };
  }));
  ok(`${name} : trois pastilles distinctes (pleine, pleine soleil, pointillés), icône et sens en trois mots`, look[0].bg !== look[1].bg && look[2].dashed && look.every((l) => l.icon && l.hint), JSON.stringify(look));
  const tally = await page.getByTestId('today-prio-tally').innerText();
  ok(`${name} : résumé des trois priorités dans le bloc du jour`, /Urgent/.test(tally) && /Peut attendre/.test(tally), tally);
  await page.goto(BASE + '#/calendar');
  await page.waitForTimeout(600);
  await ctx.close();
}
await browser.close();
ok('Aucune erreur', !errors.length, errors.join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
process.exit(results.every(Boolean) ? 0 : 1);
