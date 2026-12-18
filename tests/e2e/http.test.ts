import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { apiErrorSchema, apiResponseSchema, healthSchema } from '@busync/contracts';
import type { Express } from 'express';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config/env.js';

const config = loadConfig({ NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:1/busync_test' });

async function withApi(app: Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test('versioned health returns the shared success contract and request metadata', async () => {
  await withApi(createApp({ config, checkDatabase: async () => undefined }), async (base) => {
    const response = await fetch(`${base}/api/v1/health`, {
      headers: { Origin: 'http://localhost:5173', 'X-Request-Id': 'client-supplied' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.match(response.headers.get('X-Request-Id') ?? '', /^[a-f0-9-]{36}$/);
    assert.deepEqual(apiResponseSchema(healthSchema).parse(await response.json()), {
      data: { status: 'ok' },
    });
  });
});

test('database and deployment configuration failure return sanitized 503 responses', async () => {
  const failedCheck = async () => {
    throw new Error('private database details');
  };
  for (const app of [createApp({ config, checkDatabase: failedCheck }), createApp()]) {
    await withApi(app, async (base) => {
      const response = await fetch(`${base}/api/v1/health`);
      assert.equal(response.status, 503);
      const body = apiErrorSchema.parse(await response.json());
      assert.equal(body.error.code, 'SERVICE_UNAVAILABLE');
      assert.equal(body.error.requestId, response.headers.get('X-Request-Id'));
      assert.doesNotMatch(JSON.stringify(body), /private database/);
    });
  }
});

test('operations health stays protected and other errors use the same envelope', async () => {
  await withApi(createApp({ config, checkDatabase: async () => undefined }), async (base) => {
    const expectations: Array<{ path: string; status: number; code: string; init?: RequestInit }> =
      [
        {
          path: '/ops/health',
          status: 401,
          code: 'UNAUTHENTICATED',
          init: { headers: { Authorization: 'Bearer fake' } },
        },
        {
          path: '/health',
          status: 403,
          code: 'ORIGIN_DENIED',
          init: { headers: { Origin: 'https://unapproved.example' } },
        },
        { path: '/missing', status: 404, code: 'NOT_FOUND', init: undefined },
        {
          path: '/health',
          status: 400,
          code: 'INVALID_BODY',
          init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' },
        },
      ];
    for (const { path, status, code, init } of expectations) {
      const response = await fetch(`${base}/api/v1${path}`, init);
      assert.equal(response.status, status);
      const body = apiErrorSchema.parse(await response.json());
      assert.equal(body.error.code, code);
      assert.equal(body.error.requestId, response.headers.get('X-Request-Id'));
      if (status === 401) assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer');
      if (status === 403) assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    }
  });
});
