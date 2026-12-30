import { Router } from 'express';
import { z } from 'zod';
import { announcementSeveritySchema, type EventEnvelope, type Principal } from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { PushSender } from '../../infrastructure/push/index.js';
import type { Assignments } from '../assignments/index.js';
import type { TransportQueries, TripSnapshot } from '../assignments/transport.js';
import { toPrincipal, type Users } from '../users/index.js';
import { digest } from '../auth/secrets.js';
import {
  actor,
  conflict,
  duplicate,
  forbidden,
  institutionOf,
  missing,
  newId,
  pageQuery,
  requestId,
  sendPage,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';

const deviceSchema = z.strictObject({
  token: z.string().trim().min(20).max(4096),
  platform: z.enum(['web', 'android']),
});
const approachSchema = z.object({
  stopId: z.string(),
  capturedAt: z.iso.datetime(),
  distanceM: z.number().nonnegative(),
  etaSeconds: z.number().nonnegative(),
});

interface Notice extends TenantRow {
  eventId: string;
  recipientId: string;
  type: 'announcement' | 'approach' | 'leave';
  title: string;
  message: string;
  createdAt: string;
  readAt?: string;
  severity: z.infer<typeof announcementSeveritySchema>;
  href: string;
  expiresAt: Date;
  tripId?: string;
  stopId?: string;
  pushState: 'pending' | 'accepted' | 'failed' | 'disabled';
  attempts: number;
  nextAttempt: Date;
  lease?: string;
  leaseUntil?: Date;
  acceptedDeviceIds?: string[];
  finishedDeviceIds?: string[];
}

interface Device extends TenantRow, z.infer<typeof deviceSchema> {
  userId: string;
  sessionId: string;
  tokenHash: string;
  updatedAt: Date;
}
type NoticeInput = Pick<
  Notice,
  'institutionId' | 'eventId' | 'recipientId' | 'title' | 'message' | 'severity' | 'href' | 'type'
> & {
  expiresAt?: Date;
  tripId?: string;
  stopId?: string;
};

function dto(row: Notice) {
  const { _id, title, message, createdAt, readAt, severity, href, pushState } = row;
  return { id: _id, title, message, createdAt, readAt, severity, href, pushState };
}

export function createNotifications(
  storage: Storage,
  people: Users,
  assignments: Assignments,
  transport?: TransportQueries,
  push?: PushSender,
) {
  const notices = storage.collection<Notice>('notifications', [
    { key: { institutionId: 1, recipientId: 1, eventId: 1 }, unique: true },
    { key: { institutionId: 1, recipientId: 1, _id: -1 } },
    { key: { pushState: 1, nextAttempt: 1, leaseUntil: 1 } },
    { key: { institutionId: 1, expiresAt: 1, pushState: 1 } },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
  const devices = storage.collection<Device>('pushDevices', [
    { key: { tokenHash: 1 }, unique: true },
    { key: { institutionId: 1, userId: 1, updatedAt: -1 } },
    { key: { sessionId: 1 } },
    { key: { updatedAt: 1 }, expireAfterSeconds: 14 * 86_400 },
  ]);

  type Payload = Pick<Notice, 'type' | 'eventId' | 'tripId' | 'stopId'>;
  type Access = (principal: Principal, notice: Payload) => Promise<boolean>;
  let canView: Access = async () => true;
  let validSession = async (_device: Device, _version: number) => {
    void _device;
    void _version;
    return true;
  };
  let reportedLeave = async (_trip: TripSnapshot, _studentId: string) => {
    void _trip;
    void _studentId;
    return false;
  };

  async function enqueueMany(inputs: NoticeInput[], session?: Transaction) {
    if (!inputs.length) return;
    const now = new Date();
    const collection = await notices();
    const operations = inputs.map(({ expiresAt, ...input }) => ({
      updateOne: {
        filter: {
          institutionId: input.institutionId,
          recipientId: input.recipientId,
          eventId: input.eventId,
        },
        update: {
          $setOnInsert: {
            _id: newId(),
            ...input,
            expiresAt: expiresAt ?? new Date(now.getTime() + 30 * 86_400_000),
            createdAt: now.toISOString(),
            pushState: push ? ('pending' as const) : ('disabled' as const),
            attempts: 0,
            nextAttempt: now,
          },
        },
        upsert: true,
      },
    }));
    await collection.bulkWrite(operations, { ordered: !!session, session });
  }

  async function revokeSession(sessionId: string, session: Transaction) {
    await (await devices()).deleteMany({ sessionId }, { session });
  }

  async function removeAnnouncement(institutionId: string, eventId: string, session: Transaction) {
    await (
      await notices()
    ).deleteMany({ institutionId, eventId, type: 'announcement' }, { session });
  }

  async function leaveCorrection(
    trip: TripSnapshot,
    recipientId: string,
    eventId: string,
    session: Transaction,
  ) {
    await enqueueMany(
      [
        {
          institutionId: trip.institutionId,
          recipientId,
          eventId,
          type: 'leave',
          tripId: trip.id,
          title: 'Trip manifest updated',
          message: 'Review the latest non-travel status in the trip manifest.',
          href: `/staff/manifests?trip=${trip.id}`,
          severity: 'info',
        },
      ],
      session,
    );
  }

  async function consume(event: EventEnvelope, now = new Date()) {
    if (event.type !== 'trip.eta.updated' || !transport || !event.scope.tripId) return;
    const parsed = approachSchema.safeParse(event.data);
    if (!parsed.success) return;
    const { stopId, capturedAt, distanceM, etaSeconds } = parsed.data;
    const age = now.getTime() - Date.parse(capturedAt);
    if (age < 0 || age > 120_000 || etaSeconds === 0) return;
    const { institutionId, tripId, serviceId } = event.scope;
    const trip = await transport.trip(institutionId, tripId);
    if (
      !trip ||
      trip.institutionId !== institutionId ||
      trip.serviceId !== serviceId ||
      trip.status !== 'in_progress' ||
      !trip.stopIds.includes(stopId)
    )
      return;
    const policy = await people.settings(institutionId);
    if (
      !policy.approachingAlertsEnabled ||
      age > policy.approachingFreshnessSeconds * 1000 ||
      distanceM > policy.approachingDistanceMeters ||
      etaSeconds > policy.approachingEtaSeconds
    )
      return;
    const roster = await assignments.roster(
      institutionId,
      trip.serviceId,
      trip.serviceDate,
      trip.direction,
    );
    const eligible = await (
      await people.users()
    )
      .find(
        {
          institutionId,
          _id: {
            $in: roster.filter((row) => row.stopId === stopId).map(({ studentId }) => studentId),
          },
          status: 'active',
          roles: 'student',
          'preferences.approachingStop': true,
        },
        { projection: { _id: 1 } },
      )
      .toArray();
    try {
      const travelling = [];
      for (const user of eligible) {
        if (!(await reportedLeave(trip, user._id))) travelling.push(user);
      }
      await enqueueMany(
        travelling.map(({ _id }) => ({
          institutionId,
          recipientId: _id,
          eventId: `approach:${tripId}:${stopId}`,
          type: 'approach',
          tripId,
          stopId,
          title: 'Bus approaching your stop',
          message: 'Your bus is nearing your pickup stop. Check the current journey.',
          severity: 'info',
          href: `/student/track/${tripId}`,
          expiresAt: new Date(now.getTime() + 30 * 60_000),
        })),
      );
    } catch (error) {
      if (!duplicate(error)) throw error;
    }
  }

  async function dispatchPending(limit = 25) {
    if (!push) return 0;
    const collection = await notices();
    let processed = 0;
    for (; processed < Math.min(limit, 100); processed++) {
      const now = new Date();
      const lease = newId();
      const notice = await collection.findOneAndUpdate(
        {
          pushState: 'pending',
          nextAttempt: { $lte: now },
          expiresAt: { $gt: now },
          $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lt: now } }],
        },
        { $set: { lease, leaseUntil: new Date(now.getTime() + 120_000) } },
        { returnDocument: 'after', sort: { nextAttempt: 1 } },
      );
      if (!notice) break;
      const user = await people.find(notice.institutionId, notice.recipientId);
      const registered =
        user?.status === 'active' &&
        user.preferences.push &&
        (await canView(toPrincipal(user), notice)) &&
        (notice.type !== 'approach' || user.preferences.approachingStop)
          ? await (
              await devices()
            )
              .find({
                institutionId: notice.institutionId,
                userId: notice.recipientId,
              })
              .sort({ updatedAt: -1 })
              .limit(5)
              .toArray()
          : [];
      let retry = false;
      const accepted = new Set(notice.acceptedDeviceIds);
      const finished = new Set(notice.finishedDeviceIds);
      for (const device of registered) {
        if (finished.has(device._id) || !user || !(await validSession(device, user.tokenVersion)))
          continue;
        const result = await push.send(device, { title: 'Busync update', href: notice.href });
        if (result === 'retry') retry = true;
        else {
          finished.add(device._id);
          if (result === 'accepted') accepted.add(device._id);
          if (result === 'invalid')
            await (await devices()).deleteOne({ _id: device._id, tokenHash: device.tokenHash });
          await collection.updateOne(
            { _id: notice._id, lease },
            {
              $set: { acceptedDeviceIds: [...accepted], finishedDeviceIds: [...finished] },
            },
          );
        }
      }
      const attempts = notice.attempts + 1;
      const pushState =
        retry && attempts < 5
          ? 'pending'
          : accepted.size
          ? 'accepted'
          : finished.size || retry
          ? 'failed'
          : 'disabled';
      await collection.updateOne(
        { _id: notice._id, lease, pushState: 'pending' },
        {
          $set: { attempts, pushState, nextAttempt: new Date(Date.now() + 30_000 * 2 ** attempts) },
          $unset: { lease: '', leaseUntil: '' },
        },
      );
    }
    return processed;
  }

  async function deliverySummary(institutionId: string) {
    const result = { pending: 0, accepted: 0, failed: 0, disabled: 0 };
    const counts = await (await notices())
      .aggregate<{ _id: keyof typeof result; count: number }>([
        { $match: { institutionId, expiresAt: { $gt: new Date() } } },
        { $group: { _id: '$pushState', count: { $sum: 1 } } },
      ])
      .toArray();
    for (const { _id, count } of counts) if (Object.hasOwn(result, _id)) result[_id] = count;
    return { ...result, configured: !!push };
  }

  const router = Router();
  router.get('/me/notifications', async (request, response) => {
    const principal = actor(response);
    const { cursor, limit } = pageQuery(request);
    const scope = {
      institutionId: institutionOf(principal),
      recipientId: principal.userId,
      expiresAt: { $gt: new Date() },
    };
    const collection = await notices();
    const rows: Notice[] = [];
    const scan = collection
      .find({
        ...scope,
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .batchSize(limit + 1);
    try {
      for await (const row of scan) {
        if (await canView(principal, row)) rows.push(row);
        if (rows.length > limit) break;
      }
    } finally {
      await scan.close();
    }
    const recentUnread = collection.find({ ...scope, readAt: { $exists: false } }).limit(101);
    let unread = 0;
    try {
      for await (const row of recentUnread) {
        if (await canView(principal, row)) unread++;
      }
    } finally {
      await recentUnread.close();
    }
    response.json({
      data: rows.slice(0, limit).map(dto),
      meta: {
        nextCursor: rows.length > limit ? rows[limit - 1]?._id : null,
        unread,
        unreadCapped: unread === 101,
        pushConfigured: !!push,
      },
    });
  });

  router.patch('/me/notifications/:id/read', async (request, response) => {
    const principal = actor(response);
    const collection = await notices();
    const key = {
      _id: requestId(request.params.id),
      institutionId: institutionOf(principal),
      recipientId: principal.userId,
      expiresAt: { $gt: new Date() },
    };
    const existing = await collection.findOne(key);
    if (!existing || !(await canView(principal, existing))) throw missing();
    const row =
      (await collection.findOneAndUpdate(
        {
          ...key,
          readAt: { $exists: false },
        },
        { $set: { readAt: new Date().toISOString() } },
        { returnDocument: 'after' },
      )) ?? (await collection.findOne(key));
    if (!row) throw missing();
    sendData(response, dto(row));
  });

  router.post('/me/notifications/read-all', async (_request, response) => {
    const principal = actor(response);
    const result = await (
      await notices()
    ).updateMany(
      {
        institutionId: institutionOf(principal),
        recipientId: principal.userId,
        readAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      },
      { $set: { readAt: new Date().toISOString() } },
    );
    sendData(response, { updated: result.modifiedCount });
  });

  router.get('/me/push-devices', async (request, response) => {
    const principal = actor(response);
    const { cursor, limit } = pageQuery(request);
    const rows = await (
      await devices()
    )
      .find({
        institutionId: institutionOf(principal),
        userId: principal.userId,
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    sendPage(response, rows, limit, ({ _id, platform, updatedAt }) => ({
      id: _id,
      platform,
      updatedAt,
    }));
  });

  router.post('/me/push-devices', async (request, response) => {
    const principal = actor(response);
    const sessionId = response.locals.sessionId;
    if (!sessionId) throw forbidden();
    const input = validate(deviceSchema, request.body);
    const institutionId = institutionOf(principal);
    const tokenHash = digest(input.token);
    let device;
    try {
      device = await (
        await devices()
      ).findOneAndUpdate(
        {
          tokenHash,
          userId: principal.userId,
          institutionId,
        },
        {
          $setOnInsert: { _id: newId(), tokenHash, userId: principal.userId, institutionId },
          $set: { ...input, sessionId, updatedAt: new Date() },
        },
        { upsert: true, returnDocument: 'after' },
      );
    } catch (error) {
      if (duplicate(error))
        throw conflict('This device token is already registered to another account.');
      throw error;
    }
    sendData(response.status(201), { id: device?._id, platform: input.platform });
  });

  router.delete('/me/push-devices/:id', async (request, response) => {
    const principal = actor(response);
    await (
      await devices()
    ).deleteOne({
      _id: requestId(request.params.id),
      institutionId: institutionOf(principal),
      userId: principal.userId,
    });
    sendData(response, { revoked: true });
  });

  return {
    router,
    enqueueMany,
    revokeSession,
    removeAnnouncement,
    leaveCorrection,
    consume,
    dispatchPending,
    deliverySummary,
    initialize: [notices, devices],
    setAccessCheck(access: Access) {
      canView = access;
    },
    setSessionCheck(check: typeof validSession) {
      validSession = check;
    },
    setLeaveCheck(check: typeof reportedLeave) {
      reportedLeave = check;
    },
  };
}

export type Notifications = ReturnType<typeof createNotifications>;
