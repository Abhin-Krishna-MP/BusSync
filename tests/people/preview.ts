import { once } from 'node:events';
import { z } from 'zod';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { createMongo } from '../../apps/api/src/infrastructure/mongo/index.js';
import { transportMongo } from '../../apps/api/src/infrastructure/mongo/transport.js';
import { hashPassword } from '../../apps/api/src/modules/auth/secrets.js';
import { toPrincipal } from '../../apps/api/src/modules/users/index.js';
import { localDate } from '../../apps/api/src/modules/users/storage.js';
import { createRuntime } from '../../apps/api/src/workflows/runtime.js';
import { tripSnapshot } from '../../apps/api/src/workflows/transport-queries.js';
import type { Route, Schedule, Trip } from '../../apps/api/src/workflows/transport-types.js';
import { createFixtureTransport, institutionId, northId } from './fixtures/transport.js';

const environment = z
  .object({
    BUSYNC_PREVIEW_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
    BUSYNC_PREVIEW_PASSWORD: z.string().min(12).max(128),
  })
  .parse(process.env);
const config = loadConfig({
  ...process.env,
  BUSYNC_MFA_KEY: environment.BUSYNC_PREVIEW_KEY,
  EVENT_ADAPTER: 'memory',
  FIREBASE_PROJECT_ID: undefined,
  FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
});
const connectionString = new URL(config.MONGODB_URI);
if (
  config.NODE_ENV === 'production' ||
  !['127.0.0.1', 'localhost', '::1'].includes(config.API_HOST) ||
  !/^\/busync_preview_[a-z0-9_]+$/i.test(connectionString.pathname) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(connectionString.hostname)
) {
  throw new Error(
    'Use a loopback MongoDB replica set and a busync_preview_* database for the synthetic preview.',
  );
}

const now = new Date();
const fixture = createFixtureTransport(now);
const today = localDate(now);
const morning = Date.parse(`${today}T08:15:00+05:30`);
const date =
  morning - now.getTime() > 45 * 60_000
    ? today
    : new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
const mongo = createMongo(config);
const connection = await mongo.connect().catch(() => {
  throw new Error(
    'The preview could not reach MongoDB. Start a local replica set or update BUSYNC_DEMO_MONGODB_URI.',
  );
});
const topology = await connection.db?.command({ hello: 1 });
if (!topology?.setName || !topology.isWritablePrimary) {
  await mongo.close();
  throw new Error('The preview needs a writable local MongoDB replica set.');
}
const runtime = createRuntime(config, mongo.connect);
const domain = runtime.people;
if (!domain) throw new Error('Synthetic identity is unavailable.');
await domain.initialize();

const adminId = '110000000000000000000001';
const studentId = '110000000000000000000002';
const staffId = '110000000000000000000003';
const driverId = '110000000000000000000004';
const users = await domain.users.users();
const passwordHash = await hashPassword(environment.BUSYNC_PREVIEW_PASSWORD);
for (const [id, role, name] of [
  [adminId, 'admin', 'Anjali Menon'],
  [studentId, 'student', 'Meera Nair'],
  [staffId, 'staff', 'Arun Joseph'],
  [driverId, 'driver', 'Dev Kumar'],
] as const) {
  await users.updateOne(
    { _id: id },
    {
      $setOnInsert: {
        _id: id,
        institutionId,
        name,
        email: `${role}@busync.example`,
        status: 'active',
        roles: [role],
        serviceIds: role === 'staff' ? [northId] : [],
        capabilities:
          role === 'staff'
            ? [
                'assignments.manage',
                'leave.manage',
                'attendance.manage',
                'communities.manage',
                'announcements.manage',
                'reports.view',
              ]
            : [],
        tokenVersion: 0,
        passwordHash,
        preferences: { push: false, approachingStop: true },
        ...(role === 'student' && { studentNumber: 'BS-1001' }),
      },
    },
    { upsert: true },
  );
}
await (
  await domain.users.institutions()
).updateOne(
  { _id: institutionId },
  {
    $setOnInsert: {
      institutionId,
      name: 'Busync College',
      leaveCutoffMinutes: 30,
      supportEmail: 'transport@busync.example',
    },
  },
  { upsert: true },
);
const { collection } = await transportMongo(mongo.connect).open();
for (const service of fixture.services) {
  await collection('services').updateOne(
    { _id: service.id },
    { $setOnInsert: { institutionId, code: service.code, name: service.name } },
    { upsert: true },
  );
  await domain.ensureCommunity({ institutionId, serviceId: service.id, name: service.name });
}
const vehicleId = '510000000000000000000001';
await collection('vehicles').updateOne(
  { _id: vehicleId },
  { $setOnInsert: { institutionId, registration: 'DEMO-001', capacity: 30 } },
  { upsert: true },
);
const stops: Route['stops'] = [];
for (const [index, name] of ['Library Junction', 'Campus Gate'].entries()) {
  const stopId = index === 0 ? fixture.trips[0].stopIds[0] : '300000000000000000000003';
  const point = {
    type: 'Point' as const,
    coordinates: [76.324 + 0.008 * index, 10.015] as [number, number],
  };
  stops.push({ stopId, name, point, offsetMinutes: index * 25, radiusMetres: 60 });
  await collection('stops').updateOne(
    { _id: stopId },
    { $setOnInsert: { institutionId, name, point } },
    { upsert: true },
  );
}
const route: Route = {
  _id: '520000000000000000000001',
  institutionId,
  serviceId: northId,
  published: true,
  direction: 'morning',
  effectiveFrom: '2026-01-01',
  stops,
  geometry: { type: 'LineString', coordinates: stops.map(({ point }) => point.coordinates) },
};
const schedule: Schedule = {
  _id: '530000000000000000000001',
  institutionId,
  serviceId: northId,
  vehicleId,
  driverId,
  direction: 'morning',
  effectiveFrom: route.effectiveFrom,
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  startTime: '08:15',
  durationMinutes: 25,
};
await collection('routeVersions').updateOne(
  { _id: route._id },
  { $setOnInsert: route },
  { upsert: true },
);
await collection('schedules').updateOne(
  { _id: schedule._id },
  { $setOnInsert: schedule },
  { upsert: true },
);

const admin = await domain.users.find(institutionId, adminId);
if (!admin) throw new Error('Synthetic administrator is missing.');
const assignments = connection.db?.collection('assignments');
await assignments?.updateOne(
  { _id: '120000000000000000000001' },
  {
    $setOnInsert: {
      institutionId,
      studentId,
      serviceId: northId,
      direction: 'morning',
      stopId: stops[0].stopId,
      activeFrom: localDate(),
    },
  },
  { upsert: true },
);
const trip: Trip = {
  _id: `4${date.replaceAll('-', '')}${'1'.padStart(15, '0')}`,
  institutionId,
  serviceId: northId,
  scheduleId: schedule._id,
  date,
  startAt: new Date(`${date}T08:15:00+05:30`).toISOString(),
  endAt: new Date(`${date}T08:40:00+05:30`).toISOString(),
  driverId,
  vehicleId,
  status: 'ready',
  version: 1,
  route,
  overrides: [],
  stops: {},
};
await domain.storage.transaction(async (session) => {
  const current = await collection('trips').findOneAndUpdate(
    { _id: trip._id },
    { $setOnInsert: trip },
    { upsert: true, returnDocument: 'after', session },
  );
  if (current) await domain.ensureTripManifest(tripSnapshot(current), session);
});
const notices = connection.db?.collection('announcements');
if (!(await notices?.findOne({ institutionId, status: 'published' }))) {
  await domain.publishAnnouncement(
    toPrincipal(admin),
    {
      title: 'Welcome to campus transport',
      body: 'Use your Busync portal to check your pickup stop and report a day you will not be travelling.',
      severity: 'info',
      audience: 'services',
      serviceIds: [northId],
      tripIds: [],
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    },
    undefined,
    'synthetic-preview',
  );
}

const server = createApp({ config, checkDatabase: mongo.ping, runtime }).listen(
  config.API_PORT,
  config.API_HOST,
);
await once(server, 'listening');
console.info(`Developer B preview listening on http://${config.API_HOST}:${config.API_PORT}`);
console.info('Synthetic accounts are student, staff, admin and driver at @busync.example.');
process.send?.('busync-preview-ready');
let draining: Promise<unknown> | undefined;
const worker = setInterval(() => {
  if (draining) return;
  draining = runtime.outbox
    .drain()
    .catch((error: unknown) => {
      console.error('Preview could not deliver transport events.', error);
    })
    .finally(() => {
      draining = undefined;
    });
}, 2000);
const stop = () => {
  clearInterval(worker);
  domain.stopEvents?.();
  server.close(async () => {
    await draining;
    await mongo.close();
  });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
