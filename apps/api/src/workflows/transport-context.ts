import type { EventEnvelope, Principal } from '@busync/contracts';
import type { ClientSession } from 'mongoose';
import { newId, transportDatabase } from '../infrastructure/mongo/transport.js';
import { HttpError } from '../utils/http.js';
import type { TransportPartners, Trip } from './transport-types.js';

export type CollectionAccess = ReturnType<typeof transportDatabase>;

export function conflict(message: string): never {
  throw new HttpError(409, 'TRANSPORT_CONFLICT', message);
}
export function missing(): never {
  throw new HttpError(404, 'NOT_FOUND', 'Transport record was not found.');
}
export function denied(): never {
  throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this operation.');
}
export function unavailable(): never {
  throw new HttpError(
    503,
    'INTEGRATION_UNAVAILABLE',
    'A required transport integration is unavailable.',
  );
}
export const isAdmin = (actor: Principal) => actor.roles.includes('admin');
export const isStaff = (actor: Principal) => isAdmin(actor) || actor.roles.includes('staff');

export function commandContext(
  collection: CollectionAccess,
  actor: Principal,
  requestId: string,
  session: ClientSession,
  partners?: TransportPartners,
) {
  const institutionId = actor.scope.institutionId;
  const options = { session };
  const now = new Date().toISOString();
  return {
    collection,
    actor,
    institutionId,
    options,
    now,
    partners: () => partners ?? unavailable(),
    scope(serviceId: string) {
      if (!isAdmin(actor) && !actor.scope.serviceIds.includes(serviceId)) denied();
    },
    staff(serviceId?: string) {
      if (!isStaff(actor)) denied();
      if (serviceId && !isAdmin(actor) && !actor.scope.serviceIds.includes(serviceId)) denied();
    },
    admin() {
      if (!isAdmin(actor)) denied();
    },
    async audit(action: string, resourceId: string, reason: string) {
      await (partners ?? unavailable()).appendAudit(
        { actor, requestId, action, resourceId, reason },
        session,
      );
    },
    async event(type: string, trip: Trip, data: EventEnvelope['data']) {
      const eventId = newId();
      const event: EventEnvelope = {
        eventId,
        type,
        occurredAt: now,
        version: trip.version,
        scope: { institutionId, serviceId: trip.serviceId, tripId: trip._id },
        data:
          typeof data === 'object' && data && !Array.isArray(data)
            ? { ...data, actorId: actor.userId }
            : data,
      };
      await collection('outbox').insertOne(
        { _id: eventId, institutionId, event, attempts: 0, availableAt: new Date(now) },
        options,
      );
    },
  };
}
export type Command = ReturnType<typeof commandContext>;
