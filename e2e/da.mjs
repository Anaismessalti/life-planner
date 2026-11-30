// Captures de la DA « Bordeaux » : iPhone 13, Ivoire et Velours. Usage : node e2e/da.mjs [dossier]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:4173/';
const OUT = process.argv[2] || 'e2e/shots/da';
mkdirSync(OUT, { recursive: true });
const pages = (process.env.PAGES || 'today,calendar,calendar/upcoming,journal,journal/stats,journal/read,notes/courses,budget,settings').split(',');
const browser = await chromium.launch();
const errors = [];
for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: Number(process.env.DSF || 2), locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-11-25T09:00:00+01:00') });
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('text=Sauvegardes et export');
  await page.locator('input[type=file][accept*=json]').setInputFiles('e2e/demo-backup.json');
  await page.getByTestId('restore-go').click();
  await page.waitForTimeout(800);
  await page.evaluate((t) => localStorage.setItem('theme', t), theme);
  for (const p of pages) {
    await page.goto(BASE + '#/' + p);
    await page.reload();
    await page.waitForTimeout(700);
    const name = `${OUT}/${theme === 'dark' ? 'velours' : 'ivoire'}-${p.replace('/', '-')}.png`;
    await page.screenshot({ path: name, fullPage: process.env.FULL === '1' });
  }
  await ctx.close();
}
await browser.close();
console.log('Erreurs :', errors.length ? errors : 'aucune');
