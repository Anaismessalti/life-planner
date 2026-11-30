import { describe, expect, it } from 'vitest';
import { createECDH, createPublicKey, verify, randomBytes } from 'node:crypto';
// @ts-ignore pas de types
import ece from 'http_ece';
import { b64u, encryptPayload, generateVapidKeys, unb64u, vapidAuth } from '../src/webpush';

describe('Web Push', () => {
  it('chiffre un message que le navigateur sait déchiffrer (RFC 8291)', async () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const sub = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } };
    const msg = JSON.stringify({ title: 'Fajr', body: 'C’est l’heure de la prière · 06:42 é' });
    const body = await encryptPayload(sub, new TextEncoder().encode(msg));
    const out = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ua, authSecret: auth });
    expect(out.toString('utf8')).toBe(msg);
  });

  it('signe un jeton VAPID valide pour le service de push', async () => {
    const keys = await generateVapidKeys();
    expect(unb64u(keys.publicKey).length).toBe(65);
    const h = await vapidAuth('https://web.push.apple.com/QWERTY', keys, 'https://example.org/', 1_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
    expect(m[4]).toBe(keys.publicKey);
    const payload = JSON.parse(Buffer.from(unb64u(m[2])).toString());
    expect(payload).toEqual({ aud: 'https://web.push.apple.com', exp: 1_000_000 + 43200, sub: 'https://example.org/' });
    const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: keys.privateJwk.x!, y: keys.privateJwk.y! }, format: 'jwk' });
    const ok = verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(unb64u(m[3])));
    expect(ok).toBe(true);
  });
});
