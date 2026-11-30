// Rappels appli fermée, de bout en bout : appli (build) → service local (wrangler dev --var DEV:1, port 8787)
// → faux service de push (déchiffre comme le ferait l'iPhone) ; puis affichage par le service worker.
// Lancer : (cd push && npx wrangler dev --port 8787 --var DEV:1) ; npx vite preview --port 4173 ; node e2e/push.mjs
import { chromium } from 'playwright';
import http from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
const ece = createRequire(import.meta.url)('../push/node_modules/http_ece');

const BASE = process.env.BASE || 'http://localhost:4173/';
const W = process.env.W || 'http://127.0.0.1:8787';
const results = [];
const ok = (n, c, x = '') => { results.push(!!c); console.log(`${c ? '✅' : '❌'} ${n} ${c ? '' : x}`); };

// Faux service de push
const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
const auth = randomBytes(16);
const got = [];
const server = http.createServer((req, res) => {
  const c = []; req.on('data', (x) => c.push(x));
  req.on('end', () => { got.push({ at: Date.now(), msg: JSON.parse(ece.decrypt(Buffer.concat(c), { version: 'aes128gcm', privateKey: ecdh, authSecret: auth }).toString()) }); res.writeHead(201); res.end(); });
});
await new Promise((r) => server.listen(8899, '127.0.0.1', r));
const fakeSub = { endpoint: `http://127.0.0.1:8899/e2e-${Date.now()}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };

const browser = await chromium.launch({ channel: 'chromium' }); // nouveau mode sans écran : notifications autorisées
const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', viewport: { width: 390, height: 844 } });
await ctx.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
// Chromium sans accès au vrai service de Google : on remplace l'abonnement par le faux service.
await ctx.addInitScript((sub) => {
  let current = null;
  const wrap = (s) => ({ endpoint: s.endpoint, toJSON: () => s, unsubscribe: async () => { current = null; return true; } });
  PushManager.prototype.getSubscription = async function () { return current; };
  PushManager.prototype.subscribe = async function (o) { if (!o?.applicationServerKey) throw new Error('clé'); current = wrap(sub); return current; };
}, fakeSub);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const idbPut = (store, rec) => page.evaluate(([store, rec]) => new Promise((r) => { const q = indexedDB.open('life-planner'); q.onsuccess = () => { const tx = q.result.transaction(store, 'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = r; }; }), [store, rec]);

await page.goto(BASE + '#/today');
await page.waitForTimeout(1500);
await idbPut('meta', { key: 'pushUrl', value: W });
// Un rendez-vous à la prochaine minute pleine + 1, rappel « à l'heure »
const now = new Date(Date.now() + 2 * 60_000);
const date = now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const time = now.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const T = Date.now();
await idbPut('tasks', { id: 'rdv-push', kind: 'event', title: 'Café avec Léa', date, time, remindBefore: 0, priority: 'should', subtasks: [], status: 'todo', createdAt: T, updatedAt: T });
await page.goto(BASE + '#/settings');
await page.reload();
// Permission déjà donnée (cas d'anais) : on allume puis on active « appli fermée ».
await page.getByText('Notifications activées').click();
await page.getByTestId('push-enable').click();
await page.waitForTimeout(2500);
ok('Activer : abonnement envoyé, état « appli fermée : activé »', (await page.getByTestId('push-state').innerText()).includes('activé sur cet appareil'), await page.getByTestId('push-state').innerText().catch(() => ''));
await page.getByText('Heures de prière').waitFor();
ok('Réglages : récap du soir et prières proposés', (await page.getByText('Récap du soir').count()) > 0);
await page.getByTestId('notif-test').click();
await page.waitForTimeout(2500);
ok('Tester : notification réelle envoyée par le service', got.some((g) => g.msg.title === 'Ça marche'), JSON.stringify(got));

// L'appli est fermée : le rappel doit arriver quand même.
await page.close();
const due = new Date(`${date}T${time}:00+01:00`).getTime();
while (Date.now() < due + 15_000 && !got.some((g) => g.msg.title.startsWith('Rendez-vous'))) await new Promise((r) => setTimeout(r, 1000));
const rdv = got.find((g) => g.msg.title.startsWith('Rendez-vous'));
ok('Appli fermée : rappel du rendez-vous reçu', !!rdv && rdv.msg.body === 'Café avec Léa', JSON.stringify(got.map((g) => g.msg.title)));
ok('… à l’heure (moins de 5 s d’écart)', rdv && Math.abs(rdv.at - due) < 5000, rdv && String(rdv.at - due));

// Affichage par le service worker quand un message arrive (comme sur l'iPhone)
const p2 = await ctx.newPage();
await p2.goto(BASE + '#/today');
await p2.waitForTimeout(1500);
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
const cdp = await ctx.newCDPSession(p2);
await cdp.send('ServiceWorker.enable');
const regId = await new Promise((r) => { cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && r(e.registrations[0].registrationId)); });
await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(BASE).origin, registrationId: regId, data: JSON.stringify({ title: 'Asr', body: "C'est l'heure de la prière (14:21)", tag: 'pr:asr:x', url: '#/today' }) });
await p2.waitForTimeout(1500);
const notes = await p2.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body]));
ok('Le service worker affiche la notification reçue', notes.some((n) => n[0] === 'Asr' && n[1].includes('14:21')), JSON.stringify(notes) + ' ' + !!sw);

ok('Aucune erreur de page', !errors.length, errors.join(' | '));
await browser.close();
server.close();
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
