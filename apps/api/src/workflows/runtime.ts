import { GoogleAuth, JWT } from 'google-auth-library';
import { createFcmSender } from '../infrastructure/push/index.js';
import type { ApiConfig } from '../config/env.js';
import { createMongoEventBus } from '../infrastructure/events/mongo.js';
import { createEventBus } from '../infrastructure/events/index.js';
import { transportMongo, type Connect } from '../infrastructure/mongo/transport.js';
import { createOutbox } from '../infrastructure/outbox/index.js';
import { createDeveloperB } from '../modules/auth/developer-b.js';
import { localDate } from '../modules/users/storage.js';
import { announceTransportChange } from './transport-announcements.js';
import { transportQueries, tripSnapshot } from './transport-queries.js';
import { transportRouter } from './transport-router.js';
import type { TransportPartners } from './transport-types.js';

function configurePush(config: ApiConfig) {
  const projectId = config.FIREBASE_PROJECT_ID;
  if (!projectId) return undefined;
  const scopes = ['https://www.googleapis.com/auth/firebase.messaging'];
  const account = config.FIREBASE_SERVICE_ACCOUNT_JSON;
  const auth = account
    ? new JWT({ email: account.client_email, key: account.private_key, scopes })
    : new GoogleAuth({ projectId, scopes });
  return createFcmSender({
    projectId,
    webOrigin: config.WEB_ALLOWED_ORIGINS[0],
    async accessToken() {
      const value = await auth.getAccessToken();
      const token = typeof value === 'string' ? value : value?.token;
      if (!token) throw new Error('FCM authentication unavailable');
      return token;
    },
  });
}

export function createRuntime(config: ApiConfig, connect: Connect) {
  const store = transportMongo(connect);
  const transport = transportQueries(store);
  const events =
    config.EVENT_ADAPTER === 'mongo'
      ? createMongoEventBus(connect)
      : createEventBus(config.EVENT_ADAPTER);
  const people = config.BUSYNC_MFA_KEY
    ? createDeveloperB({
        connect,
        transport,
        push: configurePush(config),
        mfaKey: Buffer.from(config.BUSYNC_MFA_KEY, 'hex'),
        secureCookies: config.NODE_ENV === 'production',
        ...(events && { events: { publish: events.publish, subscribe: () => () => undefined } }),
      })
    : undefined;
  const partners: TransportPartners | undefined = people && {
    async approvedDriver(institutionId, driverId, session) {
      const driver = await people.users.find(institutionId, driverId, session);
      return driver?.status === 'active' && driver.roles.includes('driver');
    },
    async studentServiceIds(actor) {
      const rows = await people.currentAssignments(
        actor.scope.institutionId,
        actor.userId,
        localDate(),
      );
      return [...new Set(rows.map((row) => row.serviceId))];
    },
    async studentCanView(actor, trip) {
      const assignments = await people.currentAssignments(
        trip.institutionId,
        actor.userId,
        localDate(),
        trip.route.direction,
      );
      return assignments.some((row) => row.serviceId === trip.serviceId);
    },
    async ensureCommunity(service, session) {
      await people.ensureCommunity(
        { institutionId: service.institutionId, serviceId: service._id, name: service.name },
        session,
      );
    },
    archiveCommunity: (service, session) =>
      people.archiveCommunity(
        { institutionId: service.institutionId, serviceId: service._id },
        session,
      ),
    ensureTripManifest: (trip, session) => people.ensureTripManifest(tripSnapshot(trip), session),
    finalizeTripManifest: (trip, session) =>
      people.finalizeTripManifest(tripSnapshot(trip), session),
    appendAudit: (entry, session) =>
      people.appendAudit(
        entry.actor,
        entry.action,
        entry.resourceId,
        [],
        entry.requestId,
        session,
        entry.reason,
      ),
  };
  const outbox = createOutbox(store, async (event) => {
    if (!people) throw new Error('Transport event consumer unavailable');
    await people.consumeTransportEvent(event);
    await announceTransportChange(people, transport, event);
    await events?.publish(event);
  });
  return {
    people,
    router: transportRouter(store, people?.identity.verifier, partners, events),
    outbox,
    events,
  };
}
