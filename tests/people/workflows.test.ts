import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { z } from 'zod';
import {
  API_BASE_PATH,
  loginResultSchema,
  sessionSchema,
  type UserSession,
} from '@busync/contracts';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { createMongo } from '../../apps/api/src/infrastructure/mongo/index.js';
import { handleError, notFound } from '../../apps/api/src/middleware/errors.js';
import { requestContext } from '../../apps/api/src/middleware/request-context.js';
import { peakOccupancy } from '../../apps/api/src/modules/assignments/index.js';
import { createDeveloperB } from '../../apps/api/src/modules/auth/developer-b.js';
import { totp } from '../../apps/api/src/modules/auth/secrets.js';
import { beforeCutoff, expandDates } from '../../apps/api/src/modules/leave/index.js';
import { counts } from '../../apps/api/src/modules/manifests/index.js';
import { csvCell, inspectCsv } from '../../apps/api/src/modules/users/csv.js';
import {
  createFixtureTransport,
  eastId,
  eastTripId,
  institutionId,
  libraryId,
  marketId,
  northId,
  northTripId,
} from './fixtures/transport.js';

test('CSV preview handles quoted records and duplicates, and export cells are safe for spreadsheets', () => {
  const rows = inspectCsv(
    'name,email,studentNumber,department,year\r\n"Test, A",a@busync.example,A1,Design,1\r\nDuplicate,a@busync.example,B2,Design,1',
  );
  assert.equal(rows[0]?.value?.name, 'Test, A');
  assert.match(rows[1]?.error ?? '', /Duplicate/);
  assert.throws(() => inspectCsv('name,email,studentNumber,department,year\n"unclosed'));
  assert.equal(csvCell('=SUM(A1:A2)'), '"\'=SUM(A1:A2)"');
  assert.equal(csvCell('North, "A"'), '"North, ""A"""');
});

test('assignment capacity uses inclusive dates and peak simultaneous occupancy', () => {
  const riders = [
    { activeFrom: '2026-01-01', activeTo: '2026-01-05' },
    { activeFrom: '2026-01-06', activeTo: '2026-01-10' },
    { activeFrom: '2026-01-10' },
  ];
  assert.equal(peakOccupancy(riders, '2026-01-01', '2026-01-09'), 1);
  assert.equal(peakOccupancy(riders, '2026-01-01', '2026-01-10'), 2);
  assert.equal(peakOccupancy(riders, '2026-01-11'), 1);
});

test('leave uses exact journey cutoffs and boarding remains independent', () => {
  assert.deepEqual(expandDates('2026-12-31', '2027-01-02'), [
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
  ]);
  assert.throws(() => expandDates('2026-12-01', '2026-12-15'));
  const at = new Date('2026-12-30T04:00:00Z');
  const fixture = createFixtureTransport(at);
  assert.equal(beforeCutoff(fixture.trips, 119, at), true);
  assert.equal(beforeCutoff(fixture.trips, 120, at), false);
  assert.deepEqual(
    counts([
      { leaveState: 'not_travelling', boardingState: 'boarded' },
      { leaveState: 'expected', boardingState: 'unconfirmed' },
    ]),
    { expected: 1, notTravelling: 1, boarded: 1, notBoarded: 0, unconfirmed: 1 },
  );
  assert.equal(totp(Buffer.from('12345678901234567890'), 1), '287082');
});

const mongoUri = process.env.BUSYNC_TEST_MONGODB_URI;
const password = 'synthetic password for tests only';
const idSchema = z.object({ id: z.string() });
const createdSchema = z.object({ profile: idSchema, code: z.string() });

function decodeBase32(value: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of value) {
    buffer = (buffer << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

test(
  'Developer B HTTP workflows preserve tenant scope, history, deduplication and session revocation',
  {
    skip: !mongoUri,
    timeout: 70_000,
  },
  async (t) => {
    assert.ok(mongoUri);
    const uri = new URL(mongoUri);
    uri.pathname = `/busync_test_${randomBytes(9).toString('hex')}`;
    const mongo = createMongo(loadConfig({ NODE_ENV: 'test', MONGODB_URI: uri.toString() }));
    const now = new Date();
    const { transport, trips } = createFixtureTransport(now);
    const currentDate = trips[0]?.serviceDate;
    assert.ok(currentDate);
    const database = (await mongo.connect()).db;
    assert.ok(database);
    const controlEvents = database.collection('testAccessEvents');
    await controlEvents.createIndex({ eventId: 1 }, { unique: true });
    const domain = createDeveloperB({
      connect: mongo.connect,
      mfaKey: randomBytes(32),
      secureCookies: false,
      transport,
      now: () => now,
      events: {
        async publish() {},
        subscribe() {
          return () => undefined;
        },
        async stage(event, session) {
          await controlEvents.insertOne(event, { session });
        },
      },
      push: {
        async send() {
          return 'accepted';
        },
      },
    });
    const app = express();
    app.use(requestContext);
    app.use(API_BASE_PATH, express.json(), domain.publicRouter, domain.protectedRouter);
    app.get(`${API_BASE_PATH}/services`, (_request, response) =>
      response.json({ reachedTransport: true }),
    );
    app.use(notFound, handleError);
    const server = app.listen(0, '127.0.0.1');
    t.after(async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const connection = await mongo.connect();
      assert.match(connection.db?.databaseName ?? '', /^busync_test_[a-f0-9]{18}$/);
      await connection.db?.dropDatabase();
      await mongo.close();
    });
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}${API_BASE_PATH}`;
    await domain.initialize();

    async function http(
      path: string,
      options: {
        status?: number;
        method?: string;
        body?: unknown;
        user?: UserSession;
        cookie?: string;
      } = {},
    ) {
      const response = await fetch(`${base}${path}`, {
        method: options.method ?? 'GET',
        headers: {
          ...(options.user && { Authorization: `Bearer ${options.user.accessToken}` }),
          ...(options.cookie && { Cookie: options.cookie }),
          ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
      });
      const value: unknown = await response.json();
      assert.equal(
        response.status,
        options.status ?? 200,
        `${options.method ?? 'GET'} ${path} — ${JSON.stringify(value)}`,
      );
      return { value, cookie: response.headers.get('set-cookie') };
    }
    async function data<T>(
      path: string,
      schema: { parse(input: unknown): T },
      options?: Parameters<typeof http>[1],
    ) {
      const envelope = z.object({ data: z.unknown() }).parse((await http(path, options)).value);
      return schema.parse(envelope.data);
    }
    async function login(email: string) {
      return data('/auth/login', sessionSchema, {
        method: 'POST',
        body: { email, password, client: 'native' },
      });
    }
    async function activate(code: string) {
      await http('/auth/invitations/accept', { method: 'POST', body: { code, password } });
    }

    assert.deepEqual((await http('/services')).value, { reachedTransport: true });
    await http('/me', { status: 401 });
    const owner = await domain.users.provision(institutionId, {
      name: 'Admin Test',
      email: 'admin@busync.example',
      roles: ['admin'],
      serviceIds: [],
      capabilities: [],
    });
    const outsiderInvite = await domain.users.provision('100000000000000000000002', {
      name: 'Outside Staff',
      email: 'outside@busync.example',
      roles: ['staff'],
      serviceIds: [northId],
      capabilities: ['attendance.manage'],
    });
    await activate(owner.code);
    await activate(outsiderInvite.code);
    const first = await data('/auth/login', loginResultSchema, {
      method: 'POST',
      body: { email: owner.profile.email, password, client: 'native' },
    });
    assert.ok('challenge' in first && first.setupSecret);
    const mfaCode = totp(decodeBase32(first.setupSecret), Math.floor(now.getTime() / 30_000));
    const admin = await data('/auth/mfa', sessionSchema, {
      method: 'POST',
      body: { challenge: first.challenge, code: mfaCode },
    });
    await http('/auth/mfa', {
      status: 401,
      method: 'POST',
      body: { challenge: first.challenge, code: mfaCode },
    });

    async function invite(
      email: string,
      roles: string[],
      serviceIds: string[] = [],
      capabilities: string[] = [],
    ) {
      const invitation = await data('/users', createdSchema, {
        status: 201,
        method: 'POST',
        user: admin,
        body: {
          email,
          name: roles[0] + ' Test',
          roles,
          serviceIds,
          capabilities,
          reason: 'Synthetic fixture',
        },
      });
      await activate(invitation.code);
      return login(email);
    }
    const student = await invite('student@busync.example', ['student']);
    const staff = await invite(
      'staff@busync.example',
      ['staff'],
      [northId],
      [
        'attendance.manage',
        'leave.manage',
        'assignments.manage',
        'communities.manage',
        'announcements.manage',
        'reports.view',
      ],
    );
    const leaveStaff = await invite(
      'leave-staff@busync.example',
      ['staff'],
      [northId],
      ['leave.manage'],
    );
    const driver = await invite('driver@busync.example', ['driver']);
    const outsider = await login('outside@busync.example');
    assert.ok(trips[0]);
    trips[0].driverId = driver.principal.userId;

    await http('/users', { status: 403, user: student });
    await http(`/users/${admin.principal.userId}`, {
      status: 403,
      user: admin,
      method: 'PATCH',
      body: { roles: ['student'], reason: 'Cannot change own permissions' },
    });
    await http(`/trips/${northTripId}/manifest`, { status: 404, user: outsider });
    await http(`/trips/${eastTripId}/manifest`, { status: 403, user: staff });
    const group = await domain.ensureCommunity({
      institutionId,
      serviceId: northId,
      name: 'North Campus',
    });
    const otherGroup = await domain.ensureCommunity({
      institutionId,
      serviceId: eastId,
      name: 'East Campus',
    });
    assert.equal(
      (await domain.ensureCommunity({ institutionId, serviceId: northId, name: 'North Campus' }))
        ._id,
      group._id,
    );

    const assignmentInput = {
      studentId: student.principal.userId,
      serviceId: northId,
      stopId: libraryId,
      direction: 'morning',
      activeFrom: currentDate,
      reason: 'Initial assignment',
    };
    await http('/assignments', {
      status: 409,
      user: admin,
      method: 'POST',
      body: { ...assignmentInput, stopId: marketId },
    });
    const originalAssignment = await data('/assignments', idSchema, {
      status: 201,
      user: admin,
      method: 'POST',
      body: assignmentInput,
    });
    await http('/assignments', { status: 409, user: admin, method: 'POST', body: assignmentInput });
    assert.equal(
      (await domain.currentAssignments(institutionId, student.principal.userId, currentDate))
        .length,
      1,
    );
    assert.equal(await domain.canAccessService(student.principal, northId), true);
    assert.equal(await domain.canSubscribeTrip(student.principal, northTripId, 'tracking'), true);
    assert.equal(await domain.canSubscribeTrip(student.principal, northTripId, 'manifest'), false);
    assert.equal(await domain.canSubscribeTrip(driver.principal, northTripId, 'manifest'), true);
    assert.equal(await domain.canSubscribeTrip(outsider.principal, northTripId, 'tracking'), false);
    assert.ok(
      await controlEvents.findOne({
        'data.userId': student.principal.userId,
        'data.reason': 'assignment',
      }),
    );
    assert.equal(await domain.canSubscribeCommunity(student.principal, otherGroup._id), false);
    await http(`/communities/${group._id}/messages`, {
      status: 403,
      method: 'POST',
      user: student,
      body: { text: 'Before discussion', clientMessageId: randomUUID() },
    });
    await http(`/communities/${group._id}`, {
      user: staff,
      method: 'PATCH',
      body: { mode: 'discussion', reason: 'Enable discussion' },
    });
    const chat = { text: 'Meeting at the library', clientMessageId: randomUUID() };
    const message = await data(`/communities/${group._id}/messages`, idSchema, {
      status: 201,
      method: 'POST',
      body: chat,
      user: student,
    });
    const retry = await data(`/communities/${group._id}/messages`, idSchema, {
      method: 'POST',
      body: chat,
      user: student,
    });
    assert.equal(message.id, retry.id);
    await http(`/messages/${message.id}/report`, {
      user: staff,
      method: 'POST',
      body: { reason: 'Review a synthetic report' },
    });
    await http(`/communities/${group._id}/messages?reported=true`, { user: student, status: 403 });
    assert.deepEqual(
      await data(`/communities/${group._id}/messages?reported=true`, z.array(idSchema), {
        user: staff,
      }),
      [message],
    );
    await http(`/messages/${message.id}/dismiss`, {
      user: staff,
      method: 'POST',
      body: { reason: 'Reviewed and cleared' },
    });
    assert.deepEqual(
      await data(`/communities/${group._id}/messages?reported=true`, z.array(idSchema), {
        user: staff,
      }),
      [],
    );
    const roster = await data(
      `/communities/${group._id}/members?search=student`,
      z.array(idSchema),
      { user: staff },
    );
    assert.deepEqual(roster, [{ id: student.principal.userId }]);
    await http(`/communities/${group._id}/members`, { user: student, status: 403 });

    await http(`/communities/${otherGroup._id}/messages`, { status: 403, user: student });
    await http(`/communities/${group._id}/members/${student.principal.userId}`, {
      user: staff,
      method: 'PATCH',
      body: { revoked: true, reason: 'Test revocation' },
    });
    assert.equal(await domain.canSubscribeCommunity(student.principal, group._id), false);
    await http(`/communities/${group._id}/members/${student.principal.userId}`, {
      user: staff,
      method: 'PATCH',
      body: { revoked: false, reason: 'Test restoration' },
    });
    assert.equal(await domain.canSubscribeCommunity(student.principal, group._id), true);

    const leaveInput = {
      from: currentDate,
      to: currentDate,
      directions: ['morning'],
      reasonCategory: 'personal',
    };
    const firstLeave = await data('/me/leave', z.array(idSchema), {
      status: 201,
      user: student,
      method: 'POST',
      body: leaveInput,
    });
    const duplicateLeave = await data('/me/leave', z.array(idSchema), {
      status: 201,
      user: student,
      method: 'POST',
      body: leaveInput,
    });
    assert.deepEqual(firstLeave, duplicateLeave);
    await http(`/trips/${northTripId}/manifest`, { status: 403, user: student });
    const manifest = await data(
      `/trips/${northTripId}/manifest`,
      z.object({
        rows: z.array(
          z.object({
            studentId: z.string(),
            leaveState: z.string(),
            boardingState: z.string(),
            version: z.number(),
          }),
        ),
      }),
      { user: driver },
    );
    assert.equal(manifest.rows[0]?.leaveState, 'not_travelling');
    assert.equal(manifest.rows[0]?.boardingState, 'unconfirmed');
    const uriBoarding = `/trips/${northTripId}/manifest/${student.principal.userId}`;
    const checkStopped = transport.boardingAllowed;
    transport.boardingAllowed = async (trip, session) => {
      const permitted = await checkStopped(trip, session);
      if (!session && trips[0]) trips[0].driverId = staff.principal.userId;
      return permitted;
    };
    await http(uriBoarding, {
      user: driver,
      status: 403,
      method: 'PATCH',
      body: { boardingState: 'boarded', version: manifest.rows[0]?.version },
    });
    trips[0].driverId = driver.principal.userId;
    transport.boardingAllowed = checkStopped;
    await http(`/trips-for-manifest?serviceId=${northId}&date=${currentDate}&direction=morning`, {
      user: leaveStaff,
    });
    await http(`/trips/${northTripId}/manifest`, { user: leaveStaff });
    await http(uriBoarding, {
      user: leaveStaff,
      status: 403,
      method: 'PATCH',
      body: { boardingState: 'boarded', version: manifest.rows[0]?.version },
    });
    const boarding = await data(
      uriBoarding,
      z.object({ boardingState: z.string(), leaveState: z.string() }),
      {
        user: driver,
        method: 'PATCH',
        body: { boardingState: 'boarded', version: manifest.rows[0]?.version },
      },
    );
    assert.equal(boarding.leaveState, 'not_travelling');
    assert.equal(boarding.boardingState, 'boarded');
    await http(`/me/leave/${firstLeave[0]?.id}/cancel`, {
      user: student,
      method: 'POST',
      body: {},
    });
    await http(`/trips/${northTripId}/leaves/${student.principal.userId}`, {
      user: staff,
      method: 'PATCH',
      body: { state: 'not_travelling', reason: 'Authorized late correction' },
    });

    const report = await data('/reports/exports', z.object({ csv: z.string() }), {
      user: staff,
      method: 'POST',
      body: { from: currentDate, to: currentDate },
    });
    assert.match(report.csv, /North Campus/);
    assert.doesNotMatch(report.csv, /East Campus|student Test|personal/);

    const noticeInput = {
      title: 'Campus update',
      body: 'Please wait at the usual pickup spot.',
      audience: 'services',
      severity: 'warning',
      serviceIds: [northId],
      tripIds: [],
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
    };
    await http('/announcements', {
      status: 403,
      user: staff,
      method: 'POST',
      body: { ...noticeInput, serviceIds: [eastId] },
    });
    const device = await data('/me/push-devices', idSchema, {
      status: 201,
      user: student,
      method: 'POST',
      body: { platform: 'android', token: 'synthetic-registration-token-01234567890' },
    });
    await http('/me/profile', {
      user: student,
      method: 'PATCH',
      body: { preferences: { push: true, approachingStop: true } },
    });
    const notice = await data('/announcements', idSchema, {
      status: 201,
      user: staff,
      method: 'POST',
      body: noticeInput,
    });
    await http(`/announcements/${notice.id}`, { user: student });
    await http(`/announcements/${notice.id}/pin`, { user: staff, method: 'POST', body: {} });
    assert.deepEqual(await data('/announcements/pinned', z.array(idSchema), { user: student }), [
      notice,
    ]);
    assert.deepEqual(
      await data(`/communities/${group._id}/announcements`, z.array(idSchema), { user: student }),
      [notice],
    );
    await http(`/announcements/${notice.id}`, { user: outsider, status: 404 });
    await domain.dispatchPending();
    const inbox = await data(
      '/me/notifications',
      z.array(z.object({ id: z.string(), pushState: z.string() })),
      { user: student },
    );
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0]?.pushState, 'accepted');
    await http(`/me/notifications/${inbox[0]?.id}/read`, {
      user: student,
      method: 'PATCH',
      body: {},
    });
    await http(`/announcements/${notice.id}/retract`, { user: staff, method: 'POST', body: {} });
    await http(`/announcements/${notice.id}`, { user: student, status: 404 });
    assert.deepEqual(await data('/me/notifications', z.array(idSchema), { user: student }), []);
    await http(`/me/push-devices/${device.id}`, { user: student, method: 'DELETE' });

    trips[0].status = 'in_progress';
    const approach = {
      type: 'trip.eta.updated',
      version: 1,
      occurredAt: now.toISOString(),
      eventId: 'test:eta:1',
      scope: { institutionId, serviceId: northId, tripId: northTripId },
      data: { stopId: libraryId, capturedAt: now.toISOString(), distanceM: 220, etaSeconds: 50 },
    };
    await domain.consumeTransportEvent(approach, now);
    assert.deepEqual(await data('/me/notifications', z.array(idSchema), { user: student }), []);
    await http(`/trips/${northTripId}/leaves/${student.principal.userId}`, {
      user: staff,
      method: 'PATCH',
      body: { state: 'expected', reason: 'Restore expected rider' },
    });
    await domain.consumeTransportEvent(approach, now);
    await domain.consumeTransportEvent({ ...approach, eventId: 'test:eta:2' }, now);
    const approachInbox = await data('/me/notifications', z.array(z.object({ href: z.string() })), {
      user: student,
    });
    assert.deepEqual(approachInbox, [{ href: `/student/track/${northTripId}` }]);

    const driverDisruption = {
      ...approach,
      type: 'trip.disruption.created',
      eventId: 'test:breakdown:1',
      data: { kind: 'breakdown' },
    };
    await domain.consumeTransportEvent(driverDisruption, now);
    await domain.consumeTransportEvent(driverDisruption, now);
    const disruptionInbox = await data(
      '/me/notifications',
      z.array(z.object({ title: z.string() })),
      { user: student },
    );
    assert.equal(
      disruptionInbox.filter(({ title }) => title === 'Bus journey interrupted').length,
      1,
    );

    await http('/institution', {
      user: admin,
      method: 'PATCH',
      body: { changeRequestsEnabled: false },
    });
    await http('/me/change-requests', {
      user: student,
      status: 409,
      method: 'POST',
      body: {
        serviceId: eastId,
        stopId: marketId,
        direction: 'evening',
        effectiveDate: currentDate,
      },
    });
    const policy = await data(
      '/institution',
      z.object({
        changeRequestsEnabled: z.boolean(),
        approachingDistanceMeters: z.number(),
      }),
      { user: student },
    );
    assert.deepEqual(policy, { changeRequestsEnabled: false, approachingDistanceMeters: 800 });
    await http('/institution', {
      user: staff,
      method: 'PATCH',
      status: 403,
      body: { changeRequestsEnabled: true },
    });

    trips[0].status = 'cancelled';
    const cancellation = {
      type: 'trip.operational_notice.requested',
      version: 2,
      eventId: 'test:cancel:1',
      occurredAt: now.toISOString(),
      scope: { institutionId, serviceId: northId, tripId: northTripId },
      data: { category: 'cancellation', state: 'active' },
    };
    await domain.consumeTransportEvent(
      { ...cancellation, scope: { ...cancellation.scope, serviceId: eastId } },
      now,
    );
    const homeNoticeTitles = () =>
      data('/announcements/pinned', z.array(z.object({ title: z.string() })), { user: student });
    assert.deepEqual(await homeNoticeTitles(), [{ title: 'Bus journey interrupted' }]);
    await domain.consumeTransportEvent(cancellation, now);
    await domain.consumeTransportEvent(cancellation, now);
    assert.deepEqual(await homeNoticeTitles(), [
      { title: 'Journey cancelled' },
      { title: 'Bus journey interrupted' },
    ]);
    assert.equal((await data('/me/notifications', z.array(idSchema), { user: student })).length, 2);
    assert.deepEqual(
      await data('/announcements/pinned', z.array(idSchema), { user: outsider }),
      [],
    );

    const csv =
      'name,email,studentNumber,department,year\nNew Rider,new@busync.example,S009,Design,2';
    const preview = await data('/students/import/preview', z.object({ previewId: z.string() }), {
      user: admin,
      method: 'POST',
      body: { csv },
    });
    await http('/students/import/commit', {
      status: 409,
      user: admin,
      method: 'POST',
      body: { csv: csv.replace('New Rider', 'Other Rider'), previewId: preview.previewId },
    });
    const commit = async () =>
      data('/students/import/commit', z.object({ imported: z.number(), replayed: z.boolean() }), {
        user: admin,
        method: 'POST',
        body: { csv, previewId: preview.previewId },
      });
    assert.deepEqual(await commit(), { imported: 1, replayed: false });
    assert.deepEqual(await commit(), { imported: 1, replayed: true });

    const restored = await data('/auth/refresh', sessionSchema, {
      method: 'POST',
      body: { refreshToken: student.refreshToken },
    });
    await http('/auth/refresh', {
      status: 401,
      method: 'POST',
      body: { refreshToken: student.refreshToken },
    });
    await http('/me', { status: 401, user: student });
    await http('/me', { user: restored });
    const browserLogin = await http('/auth/login', {
      method: 'POST',
      body: { email: 'student@busync.example', password },
    });
    assert.match(browserLogin.cookie ?? '', /HttpOnly/);
    assert.match(browserLogin.cookie ?? '', /SameSite=Strict/);
    const cookie = browserLogin.cookie?.split(';')[0];
    assert.ok(cookie);
    assert.notEqual(
      (await http('/auth/refresh', { method: 'POST', cookie, body: {} })).cookie?.split(';')[0],
      cookie,
    );

    await http(`/assignments/${originalAssignment.id}/archive`, {
      user: staff,
      method: 'POST',
      body: { reason: 'Archive regression test' },
    });
    assert.equal(await domain.canSubscribeCommunity(restored.principal, group._id), false);
    assert.deepEqual(await data('/me/notifications', z.array(idSchema), { user: restored }), []);

    await http(`/users/${student.principal.userId}/disable`, {
      user: admin,
      method: 'POST',
      body: { reason: 'Scope regression test' },
    });
    await http('/me', { status: 401, user: restored });
    await http('/auth/refresh', {
      status: 401,
      method: 'POST',
      body: { refreshToken: restored.refreshToken },
    });
    assert.equal(await domain.canSubscribeCommunity(restored.principal, group._id), false);
    await http(`/users/${staff.principal.userId}`, {
      user: admin,
      method: 'PATCH',
      body: { serviceIds: [eastId], reason: 'Staff scope moved to another service' },
    });
    assert.equal(await domain.canSubscribeCommunity(staff.principal, group._id), false);
    await http(`/communities/${group._id}/messages`, { user: staff, status: 401 });
    const staged = await controlEvents
      .find({ 'data.userId': staff.principal.userId, 'data.reason': 'account' })
      .toArray();
    assert.equal(staged.length, 1);
    assert.equal(staged[0]?.type, 'access.changed');
  },
);
