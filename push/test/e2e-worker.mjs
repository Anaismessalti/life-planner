// Lance : npx wrangler dev --port 8787 --var DEV:1   puis   node test/e2e-worker.mjs
// Faux service de push local qui déchiffre ce que le Worker envoie (comme le ferait l'iPhone).
import http from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import ece from 'http_ece';

const W = process.env.W || 'http://127.0.0.1:8787';
const b64u = (b) => Buffer.from(b).toString('base64url');
const got = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const dev = devices[req.url.slice(1)];
    if (!dev) { res.writeHead(410); return res.end(); }
    const msg = JSON.parse(ece.decrypt(Buffer.concat(chunks), { version: 'aes128gcm', privateKey: dev.ecdh, authSecret: dev.auth }).toString());
    got.push({ dev: req.url.slice(1), at: Date.now(), msg, vapid: req.headers.authorization?.startsWith('vapid t=') });
    res.writeHead(201); res.end();
  });
});
await new Promise((r) => server.listen(8899, '127.0.0.1', r));
const devices = {};
const mk = (name) => { const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); const auth = randomBytes(16); devices[name] = { ecdh, auth };
  return { endpoint: `http://127.0.0.1:8899/${name}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } }; };
const post = async (path, body) => { const r = await fetch(W + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
let fails = 0; const check = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) fails++; };

const pk = await (await fetch(W + '/vapid')).json();
check(Buffer.from(pk.publicKey, 'base64url').length === 65, 'clé publique VAPID disponible');
const auth = { device: 'test-iphone-' + Date.now(), secret: 'x'.repeat(24) };
const now = Date.now();
const items = [
  { key: 'a', at: now + 3000, title: 'Rendez-vous à 11:00', body: 'Dentiste' },
  { key: 'b', at: now + 6000, title: 'Fajr', body: 'Heure de la prière' },
  { key: 'old', at: now - 3600_000, title: 'trop vieux', body: '' },
  { key: 'far', at: now + 3600_000, title: 'plus tard', body: '' },
];
let [st, r] = await post('/sync', { auth, device: auth.device, sub: mk('iphone'), items });
check(st === 200 && r.queued === 3 && r.devices === 1, `file enregistrée (${JSON.stringify(r)})`);
[st, r] = await post('/sync', { auth: { ...auth, secret: 'y'.repeat(24) }, items: [] });
check(st === 403, 'mauvais secret refusé');
[st] = await post('/sync', { auth: {}, items: [] });
check(st === 401, 'sans identification refusé');
// Deuxième appareil du même groupe (même secret) : il reçoit aussi.
await post('/sync', { auth, device: 'ipad', sub: mk('ipad') });
await new Promise((r) => setTimeout(r, 9000));
const t = (k) => got.filter((g) => g.msg.tag === k);
check(t('a').length === 2 && t('b').length === 2, `rappels a et b reçus sur les 2 appareils (${got.length} reçus)`);
check(t('a').every((g) => Math.abs(g.at - (now + 3000)) < 2500), 'à l’heure (moins de 2,5 s d’écart)');
check(got.every((g) => g.vapid), 'signature VAPID présente');
check(!t('old').length && !t('far').length, 'ni le rappel périmé ni le futur');
// Renvoyer la même liste ne renvoie pas ce qui est déjà parti.
[st, r] = await post('/sync', { auth, items: items.map((x) => (x.key === 'a' ? { ...x, at: Date.now() + 1000 } : x)) });
check(r.queued === 1, `déjà envoyés ignorés (${r.queued} en attente)`);
// Abonnement disparu (410) : oublié.
delete devices.ipad;
await post('/sync', { auth, items: [{ key: 'c', at: Date.now() + 1500, title: 'c', body: '' }] });
await new Promise((r) => setTimeout(r, 4000));
[st, r] = await post('/sync', { auth });
check(r.devices === 1, `appareil désinstallé oublié (${r.devices} appareil)`);
[st, r] = await post('/test', { auth });
check(r.results?.[0]?.status === 201, 'bouton test : envoi immédiat');
server.close();
console.log(fails ? `${fails} échec(s)` : 'Tout est bon');
process.exit(fails ? 1 : 0);
