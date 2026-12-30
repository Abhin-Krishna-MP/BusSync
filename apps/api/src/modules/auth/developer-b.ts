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
import { createManifests } from '../manifests/index.js';
import { createNotifications } from '../notifications/index.js';
import { createReports } from '../reports/index.js';
import { createUsers, toPrincipal } from '../users/index.js';
import { canManage, createStorage } from '../users/storage.js';
import { createIdentity } from './index.js';

interface DomainOptions {
  connect: () => Promise<Connection>;
  mfaKey: Buffer;
  secureCookies: boolean;
  transport?: TransportQueries;
  push?: PushSender;
  now?: () => Date;
  events?: {
    publish(event: EventEnvelope): Promise<void>;
    subscribe(handler: (event: EventEnvelope) => Promise<void>): () => void;
  };
}

export function createDeveloperB(options: DomainOptions) {
  const { transport, push, events } = options;
  const storage = createStorage(options.connect);
  const audit = createAudit(storage);
  const users = createUsers(
    storage,
    audit,
    transport?.services
      ? async (institutionId) =>
          new Set((await transport.services(institutionId)).map(({ id }) => id))
      : undefined,
  );
  const identity = createIdentity(storage, users, audit, {
    key: options.mfaKey,
    secureCookies: options.secureCookies,
    now: options.now,
  });
  const emit = async (event: EventEnvelope) => {
    try {
      await events?.publish(event);
    } catch {
      console.warn(
        JSON.stringify({ event: 'people.realtime_publish_failed', eventId: event.eventId }),
      );
    }
  };
  const assignments = createAssignments(storage, users, audit, transport);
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
  );
  const announcements = createAnnouncements(
    storage,
    users,
    assignments,
    audit,
    notifications,
    emit,
    transport,
  );
  const reports = createReports(storage, users, manifests, audit, transport);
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

  const stopEvents = events?.subscribe((event) => notifications.consume(event, options.now?.()));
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
    ensureTripManifest: manifests.ensureTripManifest,
    finalizeTripManifest: manifests.finalizeTripManifest,
    publishAnnouncement: announcements.publish,
    dispatchPending: notifications.dispatchPending,
    consumeTransportEvent: notifications.consume,
    appendAudit: audit.append,
  };
}
