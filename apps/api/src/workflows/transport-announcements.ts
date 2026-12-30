import { entityIdSchema, type EventEnvelope } from '@busync/contracts';
import { z } from 'zod';
import type { createDeveloperB } from '../modules/auth/developer-b.js';
import type { TransportQueries } from '../modules/assignments/transport.js';
import { toPrincipal } from '../modules/users/index.js';
import { canManage } from '../modules/users/storage.js';

const details = z.object({
  actorId: entityIdSchema,
  status: z.string().optional(),
  kind: z.string().optional(),
  delayMinutes: z.number().int().positive().max(720).optional(),
});

export async function announceTransportChange(
  people: ReturnType<typeof createDeveloperB>,
  transport: TransportQueries,
  event: EventEnvelope,
) {
  const { institutionId, tripId, serviceId } = event.scope;
  if (!tripId || !serviceId || !entityIdSchema.safeParse(event.eventId).success) return;
  const parsed = details.safeParse(event.data);
  if (!parsed.success) return;
  const { actorId, kind, status, delayMinutes } = parsed.data;
  let title: string;
  let body: string;
  if (event.type === 'trip.disruption.created' && kind === 'delay') {
    title = 'Bus delay';
    body = delayMinutes
      ? `Your journey is delayed by approximately ${delayMinutes} minutes.`
      : 'Your journey is delayed. Check the transport view for updates.';
  } else if (event.type === 'trip.disruption.created' && kind === 'breakdown') {
    title = 'Bus breakdown';
    body = 'A breakdown is affecting this journey. Check the transport view for updates.';
  } else if (event.type === 'trip.status.changed' && status === 'cancelled') {
    title = 'Journey cancelled';
    body = 'This journey has been cancelled. Contact transport staff if you need assistance.';
  } else if (event.type === 'trip.route.changed') {
    title = 'Temporary route change';
    body = 'Your journey has a reviewed detour. Check the updated route before travelling.';
  } else if (event.type === 'trip.vehicle.changed') {
    title = 'Substitute vehicle';
    body = 'A substitute vehicle was assigned. Check with transport staff before boarding.';
  } else return;

  const account = await people.users.find(institutionId, actorId);
  if (!account || account.status !== 'active') return;
  const principal = toPrincipal(account);
  if (!canManage(principal, 'announcements.manage', serviceId)) return;
  if (!(await transport.services(institutionId)).some((service) => service.id === serviceId))
    return;
  await people.publishAnnouncement(
    principal,
    {
      title,
      body,
      severity: 'warning',
      audience: 'trips',
      tripIds: [tripId],
      serviceIds: [],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
    undefined,
    event.eventId,
    event.eventId,
  );
}
