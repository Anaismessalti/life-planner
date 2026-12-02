// « Mon mois en jours » : un mois de novembre réaliste, vérifications + captures iPhone (clair et sombre).
import { chromium, devices } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:4173/';
const OUT = process.env.OUT || 'e2e/shots';
mkdirSync(OUT, { recursive: true });
const T = 1764000000000;
const r = (id, o) => ({ id, createdAt: T, updatedAt: T, ...o });
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const people = ['p-lea', 'p-yas', 'p-ines', 'p-sarah'];
const logs = [];
for (let d = 1; d <= 30; d++) {
  const date = `2026-11-${String(d).padStart(2, '0')}`;
  if ([9, 18, 27].includes(d)) continue; // jours sans journal
  const wd = new Date(date + 'T12:00:00').getDay();
  const items = [];
  const trip = d >= 12 && d <= 15;
  if (trip) items.push({ trackerId: 'tr-voyage', people: ['p-lea'] });
  else if (d === 28) items.push({ trackerId: 'tr-conge' });
  else if (wd === 0 || wd === 6) items.push({ trackerId: 'tr-weekend' });
  else if (d === 20) items.push({ trackerId: 'tr-malade' });
  else if (d !== 25) items.push({ trackerId: [1, 3].includes(wd) ? 'tr-bureau' : 'tr-teletravail' });
  const out = rnd();
  if (!trip && d !== 20) {
    if (out < 0.18) items.push({ trackerId: 'tr-diner', people: [people[Math.floor(rnd() * 4)]] });
    else if (out < 0.32) items.push({ trackerId: 'tr-verre', people: [people[Math.floor(rnd() * 4)], 'p-yas'] });
    else if (out < 0.42) items.push({ trackerId: 'tr-cafe', people: ['p-lea'] });
    else if (out < 0.47) items.push({ trackerId: 'tr-cinema' });
    if (wd === 6 && d % 2) items.push({ trackerId: 'tr-soiree', people: ['p-ines', 'p-sarah'] });
    if (d === 8 || d === 22) items.push({ trackerId: 'tr-famille' });
    if (d === 16) items.push({ trackerId: 'tr-date' });
  }
  if ([2, 4, 6, 11, 17, 19, 24, 26].includes(d)) items.push({ trackerId: 'tr-sport' });
  const mood = d === 20 ? 1 : 2 + Math.floor(rnd() * 4);
  const feelings = wd === 0 && d % 2 === 0 ? [{ id: 'hendaye', level: 2 }] : [];
  const sleep = trip ? { where: 'away' } : d === 16 ? { where: 'partner' } : { where: 'home' };
  logs.push(r(date, { date, mood, items, feelings, sleep }));
}
const backup = {
  app: 'life-planner', version: 1, exportedAt: new Date().toISOString(),
  tables: {
    settings: [r('userName', { value: 'Anaïs' })],
    contacts: [['p-lea', 'Léa'], ['p-yas', 'Yasmine'], ['p-ines', 'Inès'], ['p-sarah', 'Sarah']].map(([id, name], i) => r(id, { name, kind: 'person', order: i })),
    daylogs: logs,
  },
};
writeFileSync(`${OUT}/glance-backup.json`, JSON.stringify(backup));

const browser = await chromium.launch();
let fails = 0;
const ok = (label, v) => { console.log(`${v ? '✓' : '✗'} ${label}`); if (!v) fails++; };
for (const dark of [false, true]) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'fr-FR', timezoneId: 'Europe/Paris', colorScheme: dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-12-02T09:00:00+01:00') });
  await page.goto(BASE + '#/settings');
  await page.waitForSelector('text=Sauvegardes et export');
  await page.locator('input[type=file][accept*=json]').setInputFiles(`${OUT}/glance-backup.json`);
  await page.getByTestId('restore-go').click();
  await page.waitForTimeout(800);
  if (dark) await page.evaluate(() => localStorage.setItem('theme', 'dark'));
  await page.goto(BASE + '#/journal/stats');
  if (dark) await page.reload();
  await page.waitForSelector('[data-testid=analytics]');
  await page.getByRole('button', { name: 'Période précédente' }).click();
  await page.waitForSelector('[data-testid=glance-sentence]');
  const g = page.getByTestId('glance');
  if (!dark) {
    ok('Novembre : 30 jours', (await page.getByTestId('glance-total').textContent()).startsWith('30 jours'));
    ok('Frise : une case par jour', (await page.getByTestId('glance-strip').locator('span').count()) === 30);
    ok('Vacances = congé + voyage (5 jours, dont 4 en voyage)', (await page.getByTestId('glance-kind-holiday').textContent()).includes('5') && (await page.getByTestId('glance-kind-holiday').textContent()).includes('dont 4 jours en voyage'));
    ok('Jours sans journal signalés, pas comptés comme « non »', (await page.getByTestId('glance-gaps').textContent()).includes('3 jours sans journal'));
    ok('Vu du monde et sorties présents', (await page.getByTestId('glance-row-seen').count()) === 1 && (await page.getByTestId('glance-row-outings').count()) === 1);
    ok('Pas de pourcentage', !(await g.textContent()).includes('%'));
    ok('Pas de débordement horizontal', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
    console.log('Phrase :', await page.getByTestId('glance-sentence').textContent());
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  // Pour la capture seulement : on masque la barre du bas et les messages flottants.
  await page.addStyleTag({ content: '.fixed, nav { display: none !important }' });
  await g.scrollIntoViewIfNeeded();
  await g.screenshot({ path: `${OUT}/glance-${dark ? 'sombre' : 'clair'}.png` });
  await page.screenshot({ path: `${OUT}/glance-${dark ? 'sombre' : 'clair'}-page.png` });
  // Décembre en cours : 31 jours, les jours à venir ne comptent pas.
  if (!dark) {
    await page.getByRole('button', { name: 'Période suivante' }).click();
    await page.waitForTimeout(300);
    ok('Décembre en cours : pas de carte sans journal', (await page.getByTestId('glance').count()) === 0 || (await page.getByTestId('glance-total').textContent()).startsWith('31 jours'));
  }
  ok(`Aucune erreur (${dark ? 'sombre' : 'clair'})`, errors.length === 0);
  await ctx.close();
}
await browser.close();
console.log(fails ? `${fails} échec(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
