// Nouveautés du 29/11 : prières, films/séries/livres, liste de courses, random thoughts, journal allégé.
import { chromium, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${x}`); };
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
await page.clock.install({ time: new Date('2026-11-29T16:21:00+01:00') });
const idb = (store) => page.evaluate((store) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const t = q.result.transaction(store).objectStore(store).getAll(); t.onsuccess = () => r(t.result); }; }), store);
const shot = (n) => page.screenshot({ path: `e2e/shots/carnet-${n}.png`, fullPage: true });

// --- Prières ---
await page.goto(BASE + '#/today');
await page.waitForSelector('[data-testid=prayer-card]');
await page.waitForTimeout(500);
const txt = await page.getByTestId('prayer-card').innerText();
ok('Prières : les 5 sur Aujourd’hui', ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'].every((p) => txt.includes(p)), txt.replace(/\n/g, ' '));
ok('Prières : horaires de Paris le 29/11 (12°)', txt.includes('07:04') && txt.includes('12:39') && txt.includes('14:38') && txt.includes('16:58') && txt.includes('18:13'));
ok('Prières : la prochaine est Maghrib à 16:58 (il est 16:21)', (await page.getByTestId('prayer-next').innerText()).includes('Maghrib à 16:58'));
await page.getByTestId('prayer-fajr').click();
await page.getByTestId('prayer-dhuhr').click();
await page.waitForTimeout(500);
let log = (await idb('daylogs')).find((l) => l.date === '2026-11-29');
ok('Prières : cocher Fajr et Dhuhr les note au journal', ['tr-fajr', 'tr-dhuhr'].every((id) => log?.items.some((i) => i.trackerId === id)));
await page.getByTestId('prayer-dhuhr').click();
await page.waitForTimeout(400);
log = (await idb('daylogs')).find((l) => l.date === '2026-11-29');
ok('Prières : re-toucher décoche', !log.items.some((i) => i.trackerId === 'tr-dhuhr') && log.items.some((i) => i.trackerId === 'tr-fajr'));
await shot('today');
await page.getByTestId('prayer-calendar').click();
await page.waitForSelector('[data-testid=prayer-table]');
ok('Horaires : calendrier du mois avec aujourd’hui en évidence', (await page.locator('[data-testid=prayer-table] tbody tr').count()) === 30 && (await page.getByTestId('prayer-today-row').innerText()).includes('07:04'));
await page.getByTestId('prayer-settings').click();
await page.getByTestId('adj-isha-plus').click();
await page.getByTestId('adj-isha-plus').click();
await page.waitForTimeout(400);
ok('Horaires : ajuster Isha de +2 min', (await page.getByTestId('prayer-today-row').innerText()).includes('18:15'));
await page.getByRole('button', { name: '18°' }).click();
await page.waitForTimeout(400);
ok('Horaires : passer à 18° avance Fajr', (await page.getByTestId('prayer-today-row').innerText()).includes('06:26'));
await shot('prayer-sheet');
await page.keyboard.press('Escape');

// --- Journal allégé ---
await page.goto(BASE + '#/journal');
await page.waitForSelector('[data-testid=day-editor]');
ok('Journal : pas de doublon des prières le jour même (elles sont sur Aujourd’hui)', (await page.getByTestId('tracker-tr-fajr').count()) === 0);
// aujourd'hui n'a pas de détail : la section est pliée
const hasScoreBefore = await page.getByTestId('score-7').count();
const y = '2026-11-28';
await page.getByRole('button', { name: 'Jour précédent' }).click();
await page.waitForTimeout(300);
ok('Journal : les jours passés, on peut corriger ses prières', (await page.getByTestId('group-priere').count()) === 1);
ok('Journal : HENDAYE visible sans rien ouvrir', (await page.getByTestId('feeling-hendaye').count()) === 1);
ok('Journal : « Plus de détails » plié par défaut', hasScoreBefore === 0 && (await page.getByTestId('day-more').count()) === 1);
await page.getByTestId('day-more').click();
await page.getByTestId('score-7').click();
await page.waitForTimeout(400);
ok('Journal : « Plus de détails » ouvre note /10, états, gratitude', (await page.getByTestId('feelings').count()) === 1 && (await page.getByTestId('fmj-count').count()) === 1 && (await idb('daylogs')).find((l) => l.date === y)?.score === 7);
await shot('journal');

// --- Courses ---
await page.goto(BASE + '#/notes/courses');
await page.waitForSelector('[data-testid=groceries]');
const names = (await idb('groceries')).map((g) => g.name);
ok('Courses : liste préremplie', names.length > 60, `${names.length} articles`);
ok('Courses : pas de porc, ni de conserves hors thon et haricots verts', !names.some((n) => /porc|jambon|lardon|bacon|saucisson|chorizo/i.test(n)) && names.filter((n) => /bo[iî]te|conserve/i.test(n)).sort().join('|') === 'Haricots verts en boîte|Thon en boîte');
ok('Courses : la liste d’abord (vide), les habituels à part', (await page.getByTestId('grocery-row').count()) === 0 && (await page.getByTestId('grocery-catalog').count()) === 0);
await page.getByTestId('grocery-new').fill('ban');
await page.getByTestId('suggest-gr-bananes').click();
await page.getByTestId('groceries-catalog').click();
await page.getByTestId('grocery-gr-poulet').click();
await page.getByTestId('catalog-close').click();
await page.getByTestId('grocery-new').fill('Bougies parfumées');
await page.getByTestId('grocery-add').click();
await page.waitForTimeout(400);
ok('Courses : en tapant « ban », Bananes proposé ; habituels et article libre ajoutés', (await page.getByTestId('grocery-row').count()) === 3);
await page.getByTestId('grocery-row').first().click();
await page.getByTestId('groceries-amount').fill('42,50');
await page.waitForTimeout(300);
await page.getByTestId('groceries-finish').click();
await page.waitForTimeout(600);
ok('Courses : « Courses faites » retire ce qui est dans le panier', (await page.getByTestId('grocery-row').count()) === 2);
const exp = (await idb('expenses')).filter((e) => !e.deleted && e.journal?.trackerId === 'tr-courses');
const clog = (await idb('daylogs')).find((l) => l.date === '2026-11-29');
ok('Courses : une seule dépense de 42,50 € et l’activité « Courses » au journal', exp.length === 1 && exp[0].amount === 42.5 && clog?.items.filter((i) => i.trackerId === 'tr-courses').length === 1, JSON.stringify(exp.map((e) => e.amount)));
await shot('courses');

// --- Films & livres ---
await page.goto(BASE + '#/notes/films');
await page.waitForSelector('[data-testid=media]');
await page.getByTestId('media-add').click();
await page.getByTestId('media-title').fill('Dune');
await page.getByRole('button', { name: 'Livre', exact: true }).click();
await page.getByTestId('media-star-4').click();
await page.getByTestId('media-summary').fill('Paul Atréides sur Arrakis.');
await page.getByTestId('media-save').click();
await page.waitForTimeout(400);
let media = await idb('media');
ok('Films & livres : ajout avec date de début automatique', media[0]?.title === 'Dune' && media[0].kind === 'livre' && media[0].startedAt === '2026-11-29' && media[0].rating === 4 && media[0].status === 'encours');
await page.getByTestId('media-later').click();
await page.waitForTimeout(300);
await page.getByTestId('media-filter-afinir').click();
ok('Films & livres : « À finir plus tard » le range à part', (await page.getByTestId('media-card').count()) === 1);
await page.getByTestId('media-done').click();
await page.waitForTimeout(300);
media = await idb('media');
ok('Films & livres : « Je l’ai fini » pose la date de fin', media[0].status === 'fini' && media[0].finishedAt === '2026-11-29');
await page.getByTestId('media-filter-fini').click();
await shot('films');

// Film / série depuis le journal : le titre rejoint Films & livres
await page.goto(BASE + '#/journal');
await page.waitForSelector('[data-testid=day-editor]');
await page.getByTestId('group-moi').click();
await page.getByTestId('tracker-tr-ecran').click();
await page.getByRole('button', { name: 'Série', exact: true }).click();
await page.getByTestId('watch-title').fill('the bear');
await page.getByTestId('watch-add').click();
await page.waitForTimeout(500);
media = await idb('media');
ok('Journal : « Film / série » ajoute la série à la liste, en cours, datée du jour', media.some((m) => m.title === 'The bear' && m.kind === 'serie' && m.status === 'encours' && m.startedAt === '2026-11-29'));
let jl = (await idb('daylogs')).find((l) => l.date === '2026-11-29');
ok('Journal : l’activité garde le titre vu', jl.items.some((i) => i.trackerId === 'tr-ecran' && i.media?.title === 'The bear'));
await page.getByTestId('watch-progress').fill('Saison 2, épisode 4');
await page.getByTestId('watch-progress').blur();
await page.waitForTimeout(400);
ok('Journal : « où j’en suis » enregistré dans la liste', (await idb('media')).find((m) => m.title === 'The bear')?.progress === 'Saison 2, épisode 4');
await shot('journal-serie');
await page.getByTestId('watch-complete').click();
await page.waitForSelector('[data-testid=media]');
ok('« Noter, résumer » ouvre directement la fiche de la série', (await page.getByTestId('media-title').inputValue()) === 'The bear');
await page.keyboard.press('Escape');
// Un film déjà dans la liste : relié, pas de doublon
await page.goto(BASE + '#/journal');
await page.waitForSelector('[data-testid=day-editor]');
await page.getByRole('button', { name: 'Jour précédent' }).click();
await page.waitForTimeout(300);
if (!(await page.getByTestId('tracker-tr-ecran').isVisible())) await page.getByTestId('group-moi').click();
await page.getByTestId('tracker-tr-ecran').click();
await page.getByRole('button', { name: 'Série', exact: true }).click();
const before = (await idb('media')).length;
await page.getByTestId('watch-title').fill('bear');
ok('La série en cours est proposée en tapant', (await page.locator('[data-testid^=watch-sugg-]', { hasText: 'The bear' }).count()) === 1);
await page.getByTestId('watch-title').fill('THE BEAR');
await page.getByTestId('watch-add').click();
await page.waitForTimeout(400);
ok('Un titre déjà dans la liste est relié sans doublon', (await idb('media')).length === before);
await page.getByTestId('with-done').click();
await page.getByTestId('tracker-tr-cinema').click();
await page.getByTestId('watch-title').fill('Wicked');
await page.getByTestId('watch-add').click();
await page.waitForTimeout(400);
await page.goto(BASE + '#/notes/films');
await page.waitForSelector('[data-testid=media]');
ok('Un film vu au ciné n’est pas dans « En cours »', !(await page.getByTestId('media').innerText()).includes('Wicked'));
await page.getByTestId('media-filter-envie').click();
ok('… ni dans « À voir »', !(await page.getByTestId('media').innerText()).includes('Wicked'));
await page.getByTestId('media-filter-fini').click();
ok('… il est dans « Vus & lus », avec « À noter »', (await page.getByTestId('media').innerText()).includes('Wicked') && (await page.getByTestId('media-to-rate').count()) > 0);
// Un film de la liste « À voir », tapé à la main avec une autre ponctuation, et OK sans appuyer sur + : il passe dans Vus.
await page.getByTestId('media-filter-envie').click();
await page.getByTestId('media-add').click();
await page.getByTestId('media-title').fill('Spider-Man : Across the Spider-Verse');
await page.getByTestId('media-editor').getByRole('button', { name: 'Film', exact: true }).click();
await page.getByTestId('media-status-envie').click();
await page.getByTestId('media-save').click();
await page.waitForTimeout(400);
const sp0 = (await idb('media')).find((m) => m.title.startsWith('Spider'));
ok('Préparation : le film est dans « À voir »', sp0?.status === 'envie' && sp0?.kind === 'film', JSON.stringify(sp0));
await page.goto(BASE + '#/journal');
await page.waitForSelector('[data-testid=day-editor]');
for (let i = 0; i < 2; i++) { await page.getByRole('button', { name: 'Jour précédent' }).click(); await page.waitForTimeout(300); }
if (!(await page.getByTestId('tracker-tr-ecran').isVisible())) await page.getByTestId('group-moi').click();
await page.getByTestId('tracker-tr-ecran').click();
await page.getByTestId('watch-title').fill('spider man across the spider verse');
await page.getByTestId('with-done').click();
await page.waitForTimeout(500);
const sp = (await idb('media')).filter((m) => m.title.toLowerCase().startsWith('spider'));
ok('Journal : le film « à voir » passe en Vu, sans doublon', sp.length === 1 && sp[0].status === 'fini' && sp[0].finishedAt === '2026-11-27', JSON.stringify(sp));
ok('… et la journée garde le titre', (await idb('daylogs')).find((l) => l.date === '2026-11-27')?.items.find((i) => i.trackerId === 'tr-ecran')?.media?.id === sp[0]?.id);
await page.goto(BASE + '#/notes/films');
await page.waitForSelector('[data-testid=media]');
await page.getByTestId('media-filter-envie').click();
ok('Il a quitté « À voir »', !(await page.getByTestId('media').innerText()).includes('Spider'));

// --- Random thoughts ---
await page.goto(BASE + '#/notes/thoughts');
await page.waitForSelector('[data-testid=thoughts]');
await page.getByTestId('thought-input').fill('Et si je repeignais la chambre en vieux rose ?');
await page.getByTestId('thought-save').click();
await page.waitForTimeout(400);
const th = await idb('thoughts');
ok('Thoughts : enregistrée avec l’heure, sans rien saisir', th.length === 1 && (await page.getByTestId('thought-time').first().innerText()) === '16:21');
ok('Thoughts : rangée sous « Aujourd’hui »', (await page.getByTestId('thoughts').innerText()).includes("Aujourd'hui"));
await shot('thoughts');

// --- Mise en page : rien ne dépasse sur un petit iPhone ---
const small = await browser.newContext({ ...devices['iPhone SE'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const p2 = await small.newPage();
for (const h of ['#/notes', '#/notes/notes', '#/notes/films', '#/notes/thoughts', '#/today', '#/calendar/upcoming', '#/budget']) {
  await p2.goto(BASE + h);
  await p2.waitForTimeout(700);
  const over = await p2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(`iPhone SE ${h} : pas de débordement`, over <= 0, String(over));
}
ok('Aucune erreur JavaScript', errors.length === 0, errors.join(' | '));
await browser.close();
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} vérifications réussies`);
process.exit(pass === results.length ? 0 : 1);
