import { once } from 'node:events';
import express from 'express';
import helmet from 'helmet';
import { API_BASE_PATH } from '@busync/contracts';
import { z } from 'zod';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { createMongo } from '../../apps/api/src/infrastructure/mongo/index.js';
import { createEventBus } from '../../apps/api/src/infrastructure/events/index.js';
import { webCors } from '../../apps/api/src/middleware/cors.js';
import { handleError, notFound } from '../../apps/api/src/middleware/errors.js';
import { requestContext } from '../../apps/api/src/middleware/request-context.js';
import { healthRouter } from '../../apps/api/src/modules/health/index.js';
import { createDeveloperB } from '../../apps/api/src/modules/auth/developer-b.js';
import { hashPassword } from '../../apps/api/src/modules/auth/secrets.js';
import { toPrincipal } from '../../apps/api/src/modules/users/index.js';
import { localDate } from '../../apps/api/src/modules/users/storage.js';
import { createFixtureTransport, institutionId, northId } from './fixtures/transport.js';

const environment = z
  .object({
    BUSYNC_PREVIEW_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
    BUSYNC_PREVIEW_PASSWORD: z.string().min(12).max(128),
  })
  .parse(process.env);
const config = loadConfig();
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
for (const [index, trip] of fixture.trips.entries()) {
  trip.serviceDate = date;
  trip.plannedStartAt = new Date(
    `${date}T${trip.direction === 'morning' ? '08:15' : '16:30'}:00+05:30`,
  ).toISOString();
  trip.id = `4${date.replaceAll('-', '')}${String(index + 1).padStart(15, '0')}`;
}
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
const domain = createDeveloperB({
  connect: mongo.connect,
  mfaKey: Buffer.from(environment.BUSYNC_PREVIEW_KEY, 'hex'),
  secureCookies: false,
  transport: fixture.transport,
  events: createEventBus('memory'),
});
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
fixture.trips[0].driverId = driverId;
for (const service of fixture.services)
  await domain.ensureCommunity({ institutionId, serviceId: service.id, name: service.name });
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
      stopId: fixture.trips[0].stopIds[0],
      activeFrom: localDate(),
    },
  },
  { upsert: true },
);
await domain.storage.transaction(async (session) => {
  await domain.ensureTripManifest(fixture.trips[0], session);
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

const app = express();
app.disable('x-powered-by');
app.use(requestContext, helmet(), webCors(config.WEB_ALLOWED_ORIGINS));
app.use(
  API_BASE_PATH,
  express.json({ limit: '64kb' }),
  healthRouter(mongo.ping),
  domain.publicRouter,
  domain.protectedRouter,
);
app.use(notFound, handleError);
const server = app.listen(config.API_PORT, config.API_HOST);
await once(server, 'listening');
console.info(`Developer B preview listening on http://${config.API_HOST}:${config.API_PORT}`);
console.info('Synthetic accounts are student, staff, admin and driver at @busync.example.');
process.send?.('busync-preview-ready');
const stop = () => {
  domain.stopEvents?.();
  server.close(() => {
    void mongo.close();
  });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
