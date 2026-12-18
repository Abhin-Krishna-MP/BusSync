import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { principalSchema } from '@busync/contracts';
import type { NextFunction, Request, Response } from 'express';
import { authenticate } from '../../apps/api/src/middleware/auth/index.js';
import { authorize } from '../../apps/api/src/middleware/authorize/index.js';
import { HttpError } from '../../apps/api/src/utils/http.js';

const identities: unknown = JSON.parse(
  readFileSync(new URL('./fixtures/identities.json', import.meta.url), 'utf8'),
);

test('synthetic identities satisfy the shared contract without implicit capabilities', () => {
  assert.ok(Array.isArray(identities));
  assert.deepEqual(
    identities.map((identity: unknown) => principalSchema.parse(identity).roles[0]),
    ['student', 'staff', 'admin', 'driver'],
  );
  assert.ok(
    identities.every(
      (identity: unknown) => !principalSchema.parse(identity).scope.capabilities.length,
    ),
  );
});

test('authentication and authorization default to denial even with a bearer header', async () => {
  const request = { get: () => 'Bearer synthetic-test-token' } as unknown as Request;
  const response = { set: () => undefined, locals: {} } as unknown as Response;
  const next: NextFunction = () => assert.fail('A protected request advanced without a policy.');

  await assert.rejects(async () => authenticate()(request, response, next), { status: 401 });

  assert.ok(Array.isArray(identities));
  const student = principalSchema.parse(identities[0]);
  await authenticate({ verifyAccessToken: async () => student })(
    request,
    response,
    () => undefined,
  );
  assert.equal(response.locals.principal?.userId, student.userId);
  await assert.rejects(async () => authorize()(request, response, next), { status: 403 });
  await assert.rejects(
    async () =>
      authorize((principal) => principal.roles.includes('admin'))(request, response, next),
    (error) => error instanceof HttpError && error.status === 403,
  );
});
