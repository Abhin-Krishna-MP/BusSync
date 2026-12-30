import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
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
