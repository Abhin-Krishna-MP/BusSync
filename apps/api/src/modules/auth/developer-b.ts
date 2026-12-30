import { Router } from 'express';
import type { Connection } from 'mongoose';
import type { EventEnvelope, Principal } from '@busync/contracts';
import { authenticate } from '../../middleware/auth/index.js';
import type { PushSender } from '../../infrastructure/push/index.js';
import { createAnnouncements } from '../announcements/index.js';
import { createAssignments } from '../assignments/index.js';
import type { TransportQueries } from '../assignments/transport.js';
import { createAudit } from '../audit/index.js';
import { createCommunities } from '../communities/index.js';
import { createLeave } from '../leave/index.js';
import { canReadManifest, createManifests } from '../manifests/index.js';
import { createNotifications } from '../notifications/index.js';
import { createReports } from '../reports/index.js';
import { createUsers, toPrincipal } from '../users/index.js';
import { canManage, createStorage, type Transaction } from '../users/storage.js';
import { createIdentity } from './index.js';
import { createAccessEvents } from './access-events.js';

interface DomainOptions {
  connect: () => Promise<Connection>;
  mfaKey: Buffer;
  secureCookies: boolean;
  transport?: TransportQueries;
  push?: PushSender;
  now?: () => Date;
  events?: {
    publish(event: EventEnvelope): Promise<void>;
    stage?(event: EventEnvelope, session: Transaction): Promise<void>;
    subscribe(handler: (event: EventEnvelope) => Promise<void>): () => void;
  };
}

export function createDeveloperB(options: DomainOptions) {
  const { transport, push, events } = options;
  const storage = createStorage(options.connect);
  const audit = createAudit(storage);
  const emit = async (event: EventEnvelope) => {
    try {
      await events?.publish(event);
    } catch {
      console.warn(
        JSON.stringify({ event: 'people.realtime_publish_failed', eventId: event.eventId }),
      );
    }
  };
  const changes = createAccessEvents(
    events && {
      publish: emit,
      ...(events.stage && { stage: events.stage.bind(events) }),
    },
  );
  const users = createUsers(
    storage,
    audit,
    transport?.services
      ? async (institutionId) =>
          new Set((await transport.services(institutionId)).map(({ id }) => id))
      : undefined,
    changes,
  );
  const identity = createIdentity(storage, users, audit, {
    key: options.mfaKey,
    secureCookies: options.secureCookies,
    now: options.now,
  });
  const assignments = createAssignments(storage, users, audit, transport, changes);
  const notifications = createNotifications(storage, users, assignments, transport, push);
  const manifests = createManifests(storage, assignments, users, audit, transport, emit);
  const leave = createLeave(
    storage,
    assignments,
    manifests,
    users,
    audit,
    transport,
    options.now,
    notifications.leaveCorrection,
  );
  assignments.setReconciler(manifests.reconcile);
  manifests.setLeaveReader(leave.leaveReader);
  const communities = createCommunities(
    storage,
    assignments,
    users,
    audit,
    emit,
    identity.throttle,
    transport,
    changes,
  );
  const announcements = createAnnouncements(
    storage,
    users,
    assignments,
    audit,
    notifications,
    emit,
    transport,
    communities.serviceFor,
  );
  const reports = createReports(storage, users, manifests, audit, notifications, transport);
  notifications.setLeaveCheck(leave.reported);
  notifications.setSessionCheck(
    async (device, tokenVersion) =>
      !!(await (
        await identity.sessions()
      ).findOne(
        {
          _id: device.sessionId,
          institutionId: device.institutionId,
          userId: device.userId,
          tokenVersion,
          expiresAt: { $gt: new Date() },
        },
        { projection: { _id: 1 } },
      )),
  );
  notifications.setAccessCheck(async (principal, notice) => {
    if (notice.type === 'announcement') return announcements.canView(principal, notice.eventId);
    const trip =
      notice.tripId && (await transport?.trip(principal.scope.institutionId, notice.tripId));
    if (!trip || trip.institutionId !== principal.scope.institutionId) return false;
    if (notice.type === 'leave') {
      return (
        (principal.roles.includes('driver') && trip.driverId === principal.userId) ||
        canManage(principal, 'leave.manage', trip.serviceId)
      );
    }
    if (
      ['cancelled', 'completed'].includes(trip.status) ||
      (await leave.reported(trip, principal.userId))
    )
      return false;
    const rows = await assignments.current(
      trip.institutionId,
      principal.userId,
      trip.serviceDate,
      trip.direction,
    );
    return rows.some((row) => row.serviceId === trip.serviceId && row.stopId === notice.stopId);
  });

  async function canAccessService(principal: Principal, serviceId: string, date?: string) {
    const current = await users.find(principal.scope.institutionId, principal.userId);
    return (
      current?.status === 'active' && assignments.access(toPrincipal(current), serviceId, date)
    );
  }

  async function canSubscribeTrip(
    principal: Principal,
    tripId: string,
    audience: 'tracking' | 'manifest',
  ) {
    const institutionId = principal.scope.institutionId;
    const [user, trip] = await Promise.all([
      users.find(institutionId, principal.userId),
      transport?.trip(institutionId, tripId),
    ]);
    if (
      user?.status !== 'active' ||
      !trip ||
      trip.institutionId !== institutionId ||
      ['completed', 'cancelled'].includes(trip.status)
    )
      return false;
    const current = toPrincipal(user);
    if (current.roles.includes('driver') && trip.driverId === current.userId) return true;
    if (audience === 'manifest') return canReadManifest(current, trip.serviceId);
    if (
      current.roles.includes('admin') ||
      (current.roles.includes('staff') && current.scope.serviceIds.includes(trip.serviceId))
    )
      return true;
    if (!current.roles.includes('student')) return false;
    return (
      await assignments.current(institutionId, current.userId, trip.serviceDate, trip.direction)
    ).some((assignment) => assignment.serviceId === trip.serviceId);
  }

  async function findActiveDriver(institutionId: string, driverId: string, session?: Transaction) {
    const driver = await users.find(institutionId, driverId, session);
    return driver?.status === 'active' && driver.roles.includes('driver')
      ? { id: driver._id, institutionId, name: driver.name, employeeId: driver.employeeId }
      : null;
  }

  const publicRouter = Router();
  publicRouter.use(identity.router, identity.logoutRouter(notifications.revokeSession));

  const protectedRouter = Router();
  protectedRouter.use((request, response, next) => {
    const owned =
      /^\/(?:users|assignments|assignment-options|assignment-roster|change-requests|communities|messages|announcements|reports|audit-logs|institution|trips-for-manifest)(?:\/|$)/.test(
        request.path,
      ) ||
      /^\/students\/import(?:\/|$)/.test(request.path) ||
      /^\/admin\/overview\/?$/.test(request.path) ||
      /^\/trips\/[^/]+\/(?:manifest|leaves)(?:\/|$)/.test(request.path) ||
      /^\/me(?:\/?$|\/(?:profile|transport|leave|change-requests|notifications|push-devices)(?:\/|$))/.test(
        request.path,
      );
    if (!owned) {
      next('router');
      return;
    }
    response.set('Cache-Control', 'no-store');
    next();
  });
  protectedRouter.use(authenticate(identity.verifier));
  protectedRouter.use(
    identity.meRouter,
    users.router,
    assignments.router,
    leave.router,
    manifests.router,
    communities.router,
    announcements.router,
    notifications.router,
    audit.router,
    reports.router,
  );

  async function consumeTransportEvent(event: EventEnvelope, now = options.now?.() ?? new Date()) {
    if (event.type === 'trip.operational_notice.requested') {
      await announcements.consumeOperationalNotice(event, now);
    } else {
      await notifications.consume(event, now);
    }
  }

  const stopEvents = events?.subscribe(consumeTransportEvent);
  async function initialize() {
    await Promise.all(
      [
        users.users,
        users.institutions,
        users.imports,
        users.previews,
        audit.initialize,
        ...identity.initialize,
        ...assignments.initialize,
        ...notifications.initialize,
        ...manifests.initialize,
        leave.initialize,
        ...communities.initialize,
        announcements.initialize,
      ].map((initializeCollection) => initializeCollection()),
    );
  }

  return {
    publicRouter,
    protectedRouter,
    initialize,
    stopEvents,
    storage,
    users,
    identity,
    canAccessService,
    currentAssignments: assignments.current,
    ensureCommunity: communities.ensureCommunity,
    archiveCommunity: communities.archiveCommunity,
    canSubscribeCommunity: communities.canSubscribe,
    canSubscribeTrip,
    findActiveDriver,
    ensureTripManifest: manifests.ensureTripManifest,
    finalizeTripManifest: manifests.finalizeTripManifest,
    publishAnnouncement: announcements.publish,
    dispatchPending: notifications.dispatchPending,
    consumeTransportEvent,
    appendAudit: audit.append,
  };
}
