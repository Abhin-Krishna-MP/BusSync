import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import { createFcmSender } from '../../apps/api/src/infrastructure/push/index.js';
import { createServiceAccountFcmSender } from '../../apps/api/src/infrastructure/push/service-account.js';

test('FCM exchanges and caches a signed assertion, refreshes a rejected token, and detects stale devices', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  let exchanges = 0;
  const sendAttempts: string[] = [];
  const outcomes = [200, 200, 401, 404];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') {
      exchanges++;
      assert.equal(url.pathname, '/token');
      assert.ok(init?.body instanceof URLSearchParams);
      const assertion = init.body.get('assertion');
      assert.ok(assertion);
      const [head, payload, signature] = assertion.split('.');
      assert.ok(head && payload && signature);
      assert.equal(
        verify(
          'RSA-SHA256',
          Buffer.from(`${head}.${payload}`),
          publicKey,
          Buffer.from(signature, 'base64url'),
        ),
        true,
      );
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<
        string,
        string
      >;
      assert.equal(claims.aud, url.href);
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      return Response.json({
        token_type: 'Bearer',
        access_token: `synthetic-access-${exchanges}`,
        expires_in: 3600,
      });
    }
    assert.equal(url.pathname, '/v1/projects/busync-fixture/messages:send');
    sendAttempts.push(new Headers(init?.headers).get('Authorization') ?? '');
    assert.equal(init?.redirect, 'error');
    const status = outcomes.shift() ?? 500;
    return Response.json(
      status === 404 ? { error: { details: [{ errorCode: 'UNREGISTERED' }] } } : {},
      { status },
    );
  };
  const sender = createServiceAccountFcmSender({
    credentials: {
      type: 'service_account',
      project_id: 'busync-fixture',
      client_email: 'busync@example.test',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    },
    fetch: fetcher,
    now: () => Date.parse('2026-12-30T10:00:00Z'),
  });
  const device = { token: 'synthetic-token', platform: 'android' as const };
  const notice = { title: 'Busync update', href: '/student' };
  assert.deepEqual(await Promise.all([sender.send(device, notice), sender.send(device, notice)]), [
    'accepted',
    'accepted',
  ]);
  assert.equal(exchanges, 1);
  assert.equal(await sender.send(device, notice), 'retry');
  assert.equal(await sender.send(device, notice), 'invalid');
  assert.equal(exchanges, 2);
  assert.deepEqual(sendAttempts, [
    'Bearer synthetic-access-1',
    'Bearer synthetic-access-1',
    'Bearer synthetic-access-1',
    'Bearer synthetic-access-2',
  ]);
});

test('FCM works with an HTTP development origin and only adds trusted HTTPS links', async () => {
  const payloads: unknown[] = [];
  const options = {
    projectId: 'busync-fixture',
    accessToken: async () => 'synthetic-access',
    fetch: (async (_input, init) => {
      assert.ok(typeof init?.body === 'string');
      payloads.push(JSON.parse(init.body));
      return Response.json({});
    }) satisfies typeof fetch,
  };
  const web = { token: 'test-token', platform: 'web' as const };
  const android = { ...web, platform: 'android' as const };
  const notice = { title: 'Busync update', href: '/student/track' };
  const local = createFcmSender({ ...options, webOrigin: 'http://localhost:5173' });
  const hosted = createFcmSender({ ...options, webOrigin: 'https://busync.example' });
  assert.equal(await local.send(web, notice), 'accepted');
  assert.equal(await hosted.send(android, notice), 'accepted');
  assert.equal(await hosted.send(web, { ...notice, href: '//other.example/track' }), 'accepted');
  assert.equal(await hosted.send(web, notice), 'accepted');
  assert.deepEqual(
    payloads.map((payload) => (payload as { message: { webpush?: unknown } }).message.webpush),
    [
      undefined,
      undefined,
      undefined,
      { fcm_options: { link: 'https://busync.example/student/track' } },
    ],
  );
  assert.throws(() => createFcmSender({ ...options, webOrigin: 'https://busync.example/path' }));
});
