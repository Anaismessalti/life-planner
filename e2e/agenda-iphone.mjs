// Captures iPhone de l'agenda (Jour, Jour en grille, Semaine), clair et sombre. Usage : node e2e/agenda-iphone.mjs [dossier]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:4173/';
const OUT = process.argv[2] || 'e2e/shots/agenda';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${c ? '' : x}`); };
for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-11-25T10:30:00+01:00') });
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('text=Sauvegardes et export');
  await page.locator('input[type=file][accept*=json]').setInputFiles('e2e/demo-backup.json');
  await page.getByTestId('restore-go').click();
  await page.waitForTimeout(800);
  await page.evaluate((t) => localStorage.setItem('theme', t), theme);
  const shot = async (name) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}/${theme}-${name}.png` });
    await page.screenshot({ path: `${OUT}/${theme}-${name}-long.png`, fullPage: true });
  };
  await page.goto(BASE + '#/calendar/day');
  await page.reload();
  await page.waitForTimeout(1200);
  await shot('jour');
  ok(`${theme} : ruban de 7 jours`, (await page.getByTestId('strip-day').count()) === 7);
  ok(`${theme} : trait « maintenant »`, (await page.getByTestId('now-line').count()) === 1);
  const top = await page.getByTestId('day-agenda').evaluate((e) => e.getBoundingClientRect().top).catch(() => 9999);
  ok(`${theme} : la journée commence avant 330 px`, top < 330, String(top));
  await page.getByRole('button', { name: 'Grille horaire' }).click();
  await shot('jour-grille');
  await page.getByRole('button', { name: 'Liste', exact: true }).click();
  // L'onglet Agenda ramène à la semaine
  await page.locator('nav [data-testid=tab-calendar]:visible').first().click();
  await page.waitForTimeout(400);
  ok(`${theme} : onglet Agenda → Semaine`, (await page.getByTestId('week-list').count()) === 1);
  await shot('semaine');
  await page.getByTestId('strip-day').nth(3).click();
  await page.waitForTimeout(400);
  ok(`${theme} : ruban en Semaine reste en Semaine`, (await page.getByTestId('week-list').count()) === 1);
  await page.getByTestId('strip-day').nth(0).click();
  await ctx.close();
}
await browser.close();
ok('Aucune erreur', !errors.length, errors.join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} vérifications réussies`);
process.exit(results.every(Boolean) ? 0 : 1);
