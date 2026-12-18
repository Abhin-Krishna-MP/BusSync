import assert from 'node:assert/strict';
import test from 'node:test';
import {
  eventEnvelopeSchema,
  routeLineSchema,
  serviceDateSchema,
  utcTimestampSchema,
  type EventEnvelope,
} from '@busync/contracts';
import type { RouteGeometry } from '@busync/geo';
import { ConfigurationError, loadConfig } from '../../apps/api/src/config/env.js';
import { createEventBus } from '../../apps/api/src/infrastructure/events/index.js';
import { createMongo } from '../../apps/api/src/infrastructure/mongo/index.js';
import { validate } from '../../apps/api/src/middleware/validate.js';

const databaseUri = 'mongodb://127.0.0.1:1/busync_test';

test('API configuration validates origins and reports invalid settings by name only', () => {
  assert.deepEqual(
    loadConfig({
      NODE_ENV: 'production',
      MONGODB_URI: databaseUri,
      WEB_ALLOWED_ORIGINS: 'https://busync.example/, https://preview.example',
    }).WEB_ALLOWED_ORIGINS,
    ['https://busync.example', 'https://preview.example'],
  );

  const production = { NODE_ENV: 'production', MONGODB_URI: databaseUri };
  assert.throws(() => loadConfig({ ...production, EVENT_ADAPTER: 'memory' }), {
    variables: ['EVENT_ADAPTER'],
  });
  assert.throws(
    () => loadConfig({ ...production, WEB_ALLOWED_ORIGINS: 'https://busync.example/wrong' }),
    (error) => {
      assert.ok(error instanceof ConfigurationError);
      assert.deepEqual(error.variables, ['WEB_ALLOWED_ORIGINS']);
      assert.doesNotMatch(error.message, /busync\.example/);
      return true;
    },
  );
});

test('MongoDB shares an in-flight connection and retries cleanly after failure', async () => {
  const mongo = createMongo(
    loadConfig({
      NODE_ENV: 'test',
      MONGODB_URI: databaseUri,
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: '50',
    }),
  );
  try {
    const first = mongo.connect();
    assert.equal(mongo.connect(), first);
    await assert.rejects(first);
    const retry = mongo.connect();
    assert.notEqual(retry, first);
    await assert.rejects(retry);
  } finally {
    await mongo.close();
  }
});

test('shared geometry and date contracts reject invalid or ambiguous inputs', () => {
  const geometry: RouteGeometry = {
    type: 'LineString',
    coordinates: [
      [76.1, 10.2],
      [76.2, 10.3],
    ],
  };
  assert.deepEqual(validate(routeLineSchema, geometry), geometry);
  assert.throws(
    () =>
      validate(routeLineSchema, {
        type: 'LineString',
        coordinates: [
          [76.1, 91],
          [76.2, 10.3],
        ],
      }),
    { status: 400 },
  );
  assert.ok(serviceDateSchema.safeParse('2026-12-18').success);
  assert.ok(!serviceDateSchema.safeParse('2026-02-30').success);
  assert.ok(utcTimestampSchema.safeParse('2026-12-18T06:30:00Z').success);
  assert.ok(!utcTimestampSchema.safeParse('2026-12-18T12:00:00+05:30').success);
});

test('local event adapter fans out shared envelopes and supports unsubscribe', async () => {
  const bus = createEventBus('memory');
  assert.ok(bus);
  assert.equal(createEventBus('disabled'), undefined);
  const event = eventEnvelopeSchema.parse({
    eventId: 'test-event',
    type: 'trip.started',
    version: 1,
    occurredAt: '2026-12-18T06:30:00Z',
    scope: { institutionId: '000000000000000000000010' },
    data: {},
  });
  const received: EventEnvelope[] = [];
  const unsubscribe = bus.subscribe((message) => {
    received.push(message);
  });
  await bus.publish(event);
  unsubscribe();
  await bus.publish(event);
  assert.deepEqual(received, [event]);
});
