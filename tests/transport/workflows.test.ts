import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { z } from 'zod';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { createMongo } from '../../apps/api/src/infrastructure/mongo/index.js';
import { schedulesOverlap } from '../../apps/api/src/modules/schedules/rules.js';
import { encryptSecret, hashPassword, totp } from '../../apps/api/src/modules/auth/secrets.js';
import { localDate } from '../../apps/api/src/modules/users/storage.js';
import { createRuntime } from '../../apps/api/src/workflows/runtime.js';

const id = () => randomBytes(12).toString('hex');
const mongoUri = process.env.BUSYNC_TEST_MONGODB_URI;
const tripContract = z.object({
  id: z.string(),
  status: z.string(),
  trackingSessionId: z.string().optional(),
});
const record = z.object({ id: z.string() });

test('schedule overlap includes overnight journeys and observes effective dates', () => {
  const original = {
    _id: id(),
    institutionId: id(),
    serviceId: id(),
    driverId: id(),
    vehicleId: id(),
    direction: 'evening' as const,
    weekdays: [1],
    startTime: '23:45',
    durationMinutes: 90,
    effectiveFrom: '2026-12-28',
  };
  const second = { ...original, _id: id(), weekdays: [2], startTime: '00:15', durationMinutes: 30 };
  assert.equal(schedulesOverlap(original, second), true);
  assert.equal(schedulesOverlap(original, { ...second, startTime: '01:15' }), false);
  assert.equal(schedulesOverlap(original, { ...second, effectiveThrough: '2026-12-22' }), false);
});

test(
  'mounted Developer A and B workflows enforce transport permissions and commit shared effects',
  {
    skip: !mongoUri,
    timeout: 40_000,
  },
  async (t) => {
    assert.ok(mongoUri);
    const uri = new URL(mongoUri);
    const dbName = 'busync_transport_test_' + id();
    uri.pathname = '/' + dbName;
    const key = randomBytes(32);
    const config = loadConfig({
      NODE_ENV: 'test',
      MONGODB_URI: uri.toString(),
      BUSYNC_MFA_KEY: key.toString('hex'),
      EVENT_ADAPTER: 'mongo',
    });
    const mongo = createMongo(config);
    const runtime = createRuntime(config, mongo.connect);
    const people = runtime.people;
    assert.ok(people);
    const server = createApp({ config, checkDatabase: mongo.ping, runtime }).listen(0, '127.0.0.1');
    const streamAbort = new AbortController();
    t.after(async () => {
      streamAbort.abort();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const connection = await mongo.connect();
      assert.equal(connection.db?.databaseName, dbName);
      await connection.db?.dropDatabase();
      await mongo.close();
    });
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port + '/api/v1';
    const tenant = id();
    const adminId = id();
    const driverId = id();
    const studentId = id();
    const otherId = id();
    const password = 'synthetic integration password';
    const secret = randomBytes(20);
    const users = await people.users.users();
    const passwordHash = await hashPassword(password);
    for (const [name, userId, role] of [
      ['admin', adminId, 'admin'],
      ['driver', driverId, 'driver'],
      ['student', studentId, 'student'],
      ['other', otherId, 'driver'],
    ] as const) {
      await users.insertOne({
        _id: userId,
        institutionId: name === 'other' ? id() : tenant,
        email: name + '@busync.example',
        name,
        passwordHash,
        tokenVersion: 1,
        roles: [role],
        status: 'active',
        serviceIds: [],
        capabilities: [],
        preferences: { push: false, approachingStop: true },
        ...(role === 'admin' && { mfaSecret: encryptSecret(secret, key, adminId) }),
      });
    }
    const envelope = z.object({ data: z.unknown().optional(), error: z.unknown().optional() });
    async function http(
      path: string,
      token?: string,
      body?: unknown,
      status = 200,
      method?: string,
      retryKey?: string,
    ) {
      const response = await fetch(origin + path, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        headers: {
          ...(token && { Authorization: 'Bearer ' + token }),
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          ...(retryKey && { 'Idempotency-Key': retryKey }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const value = envelope.parse(await response.json());
      assert.equal(response.status, status, path + ' ' + JSON.stringify(value.error));
      return value.data;
    }
    const login = (name: string) =>
      http('/auth/login', undefined, {
        client: 'native',
        email: name + '@busync.example',
        password,
      });
    const challenge = z.object({ challenge: z.string() }).parse(await login('admin')).challenge;
    const token = (value: unknown) =>
      z.object({ accessToken: z.string() }).parse(value).accessToken;
    const admin = token(
      await http('/auth/mfa', undefined, {
        challenge,
        code: totp(secret, Math.floor(Date.now() / 30_000)),
      }),
    );
    const driver = token(await login('driver'));
    const student = token(await login('student'));
    const other = token(await login('other'));
    const reason = 'Synthetic transport test';
    const create = async (path: string, data: object) =>
      record.parse(await http(path, admin, { record: data, reason }, 201)).id;
    const vehicleId = await create('/vehicles', { registration: 'TEST-001', capacity: 30 });
    await http(
      '/vehicles',
      admin,
      { record: { registration: 'test-001', capacity: 30 }, reason },
      409,
    );
    const serviceId = await create('/services', { code: 'TEST', name: 'Campus shuttle' });
    const community = z.array(record).parse(await http('/communities', admin));
    assert.equal(community.length, 1);
    const first = await create('/stops', {
      name: 'Gate',
      point: { type: 'Point', coordinates: [76, 10] },
    });
    const second = await create('/stops', {
      name: 'Library',
      point: { type: 'Point', coordinates: [76.01, 10.01] },
    });
    const date = localDate();
    const route = await create('/services/' + serviceId + '/route-versions', {
      effectiveFrom: date,
      direction: 'morning',
      geometry: {
        type: 'LineString',
        coordinates: [
          [76, 10],
          [76.01, 10.01],
        ],
      },
      stops: [
        { stopId: first, offsetMinutes: 0, radiusMetres: 80 },
        { stopId: second, offsetMinutes: 20, radiusMetres: 80 },
      ],
    });
    await http('/route-versions/' + route + '/publish', admin, { reason });
    const schedule = {
      serviceId,
      vehicleId,
      driverId,
      direction: 'morning',
      startTime: '08:00',
      durationMinutes: 45,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      effectiveFrom: date,
    };
    const scheduleId = await create('/schedules', schedule);
    await http('/schedules', admin, { record: schedule, reason }, 409);
    await http(
      '/assignments',
      admin,
      { studentId, serviceId, direction: 'morning', stopId: first, activeFrom: date, reason },
      201,
    );
    const generate = async () =>
      tripContract.parse(await http('/trips/generate', admin, { scheduleId, date }, 201));
    const [a, b] = await Promise.all([generate(), generate()]);
    assert.equal(a.id, b.id);
    const path = '/trips/' + a.id;
    await http(path, other, undefined, 404);
    await http(path, student);
    await http(path + '/events', other, undefined, 404);
    const stream = await fetch(origin + path + '/events', {
      headers: { Authorization: 'Bearer ' + student },
      signal: AbortSignal.any([streamAbort.signal, AbortSignal.timeout(12_000)]),
    });
    assert.equal(stream.status, 200);
    const reader = stream.body?.pipeThrough(new TextDecoderStream()).getReader();
    assert.ok(reader);
    assert.match((await reader.read()).value ?? '', /: connected/);
    const manifest = z.object({ rows: z.array(z.object({ studentId: z.string() })) });
    assert.equal(
      manifest.parse(await http(path + '/manifest', admin)).rows[0]?.studentId,
      studentId,
    );
    await http(path + '/start', driver, { deviceId: 'synthetic-device' }, 409);
    await http(path + '/ready', admin, { reason });
    const start = () =>
      http(
        path + '/start',
        driver,
        { deviceId: 'synthetic-device' },
        200,
        'POST',
        'synthetic-start',
      );
    const active = tripContract.parse(await start());
    assert.equal(tripContract.parse(await start()).trackingSessionId, active.trackingSessionId);
    const capturedAt = new Date().toISOString();
    const fix = {
      sessionId: active.trackingSessionId,
      deviceId: 'synthetic-device',
      sequence: 2,
      capturedAt,
      longitude: 76,
      latitude: 10,
      accuracy: 8,
      speed: 0,
    };
    const ingest = (value: typeof fix) => http(path + '/location', driver, value);
    assert.deepEqual(await ingest(fix), { accepted: 1 });
    assert.deepEqual(await ingest({ ...fix, sequence: 1 }), { accepted: 0 });
    await http(path + '/location', other, fix, 404);
    assert.equal(
      z.object({ state: z.string() }).parse(await http(path + '/location', student)).state,
      'live',
    );
    await http(path + '/disruptions', driver, { kind: 'breakdown', reason }, 201);
    const fleet = z.array(
      z.object({ incidents: z.number(), location: z.object({ state: z.string() }) }),
    );
    const scopedFleet = fleet.parse(await http('/ops/fleet?date=' + date, admin));
    assert.equal(scopedFleet[0]?.incidents, 1);
    assert.equal(scopedFleet[0]?.location.state, 'live');
    await http('/ops/fleet?date=' + date, student, undefined, 403);
    await http(path + '/disruptions', admin, { kind: 'breakdown', reason }, 201);
    await http(path + '/location', driver, fix, 409);
    await http(path + '/cancel', admin, { reason });
    const ended = z
      .object({ state: z.string(), point: z.null() })
      .parse(await http(path + '/location', student));
    assert.equal(ended.state, 'ended');
    assert.ok((await runtime.outbox.drain()) > 0);
    assert.match((await reader.read()).value ?? '', /data: .*"type":"trip\./);
    await reader.cancel();
    const notices = z
      .array(z.object({ title: z.string() }))
      .parse(await http('/me/notifications', student));
    assert.ok(notices.some((notice) => notice.title === 'Journey cancelled'));
  },
);
