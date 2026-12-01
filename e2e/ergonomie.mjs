// Captures iPhone de l'ergonomie (Aujourd'hui, Agenda Jour/Semaine, Journal + détails d'une activité, Carnet).
// Usage : node e2e/ergonomie.mjs [dossier] [theme light|dark]
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:4173/';
const OUT = process.argv[2] || 'e2e/shots/ergonomie';
const THEME = process.argv[3] || 'light';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.clock.install({ time: new Date('2026-11-25T10:30:00+01:00') });
await page.goto(BASE + '#/settings');
await page.waitForSelector('text=Sauvegardes et export');
await page.locator('input[type=file][accept*=json]').setInputFiles('e2e/demo-backup.json');
await page.getByTestId('restore-go').click();
await page.waitForTimeout(800);
await page.evaluate((t) => localStorage.setItem('theme', t), THEME);
const shot = async (name, full = false) => { await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };
await page.goto(BASE + '#/today'); await page.reload(); await page.waitForTimeout(1200);
await shot('1-aujourdhui'); await shot('1-aujourdhui-long', true);
await page.goto(BASE + '#/calendar/day'); await page.waitForTimeout(900);
await shot('2-jour'); await shot('2-jour-long', true);
await page.goto(BASE + '#/calendar'); await page.waitForTimeout(900);
await shot('3-semaine'); await shot('3-semaine-long', true);
await page.goto(BASE + '#/journal'); await page.waitForTimeout(900);
await shot('4-journal');
const cafe = page.getByTestId('tracker-tr-cafe');
if (await cafe.count()) { await cafe.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await shot('5-journal-avant-cafe'); await cafe.click(); await page.waitForTimeout(700); await shot('5-journal-cafe'); }
await page.goto(BASE + '#/notes'); await page.waitForTimeout(900);
await shot('6-carnet');
await browser.close();
console.log(errors.length ? 'ERREURS ' + errors.join(' | ') : 'ok');
