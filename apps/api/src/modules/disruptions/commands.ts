import type { disruptionInput, routeInput } from '@busync/contracts';
import type { z } from 'zod';
import { newId } from '../../infrastructure/mongo/transport.js';
import { conflict, missing, type Command } from '../../workflows/transport-context.js';
import type { Incident, Trip } from '../../workflows/transport-types.js';
import { buildRoute } from '../routes/commands.js';
import { freshness } from '../tracking/index.js';
import { activeRoute, terminal, tripDriver, updateTrip } from '../trips/commands.js';

export async function createIncident(
  ctx: Command,
  trip: Trip,
  input: z.output<typeof disruptionInput>,
) {
  const driverReport = ctx.actor.roles.includes('driver') && ctx.actor.userId === trip.driverId;
  if (driverReport) {
    tripDriver(ctx, trip);
    const fix =
      trip.tracking &&
      (await ctx.collection('latestLocations').findOne(
        {
          institutionId: trip.institutionId,
          _id: trip._id,
          sessionId: trip.tracking.id,
        },
        ctx.options,
      ));
    if (
      !fix ||
      freshness(trip, fix, Date.parse(ctx.now)) !== 'live' ||
      fix.speed === undefined ||
      fix.speed > 1 ||
      fix.accuracy > 35 ||
      !['breakdown', 'delay'].includes(input.kind)
    ) {
      conflict('Park safely with a recent GPS reading before reporting a delay or breakdown.');
    }
  } else ctx.staff(trip.serviceId);
  if (terminal(trip)) conflict('This trip is closed.');
  const current =
    !driverReport && input.kind === 'breakdown' && trip.status === 'in_progress'
      ? await updateTrip(ctx, trip, 'interrupt', { reason: input.reason })
      : trip;
  const incident: Incident = {
    ...input,
    _id: newId(),
    institutionId: trip.institutionId,
    tripId: trip._id,
    status: 'open',
    updatedAt: ctx.now,
  };
  await ctx.collection('disruptions').insertOne(incident, ctx.options);
  await ctx.audit('trip.disruption.created', incident._id, input.reason);
  const versioned = { ...current, version: current.version + 1 };
  await ctx
    .collection('trips')
    .replaceOne({ _id: trip._id, institutionId: trip.institutionId }, versioned, ctx.options);
  await ctx.event('trip.disruption.created', versioned, {
    incidentId: incident._id,
    kind: input.kind,
    ...(input.delayMinutes && { delayMinutes: input.delayMinutes }),
  });
  return incident;
}

export async function updateIncident(
  ctx: Command,
  id: string,
  status: 'acknowledged' | 'resolved',
  reason: string,
) {
  const key = { _id: id, institutionId: ctx.institutionId };
  const incidents = ctx.collection('disruptions');
  const incident = (await incidents.findOne(key, ctx.options)) ?? missing();
  const trip =
    (await ctx
      .collection('trips')
      .findOne({ institutionId: ctx.institutionId, _id: incident.tripId }, ctx.options)) ??
    missing();
  ctx.staff(trip.serviceId);
  if (incident.status === status) return incident;
  if (
    incident.status === 'resolved' ||
    (status === 'resolved' && incident.status !== 'acknowledged')
  )
    conflict('Acknowledge the open incident before resolving it.');
  const next = { ...incident, status, updatedAt: ctx.now };
  await incidents.replaceOne(key, next, ctx.options);
  const changedTrip = { ...trip, version: trip.version + 1 };
  await ctx
    .collection('trips')
    .replaceOne({ _id: trip._id, institutionId: trip.institutionId }, changedTrip, ctx.options);
  await ctx.audit('trip.disruption.updated', id, reason);
  await ctx.event('trip.disruption.updated', changedTrip, {
    incidentId: id,
    status,
    kind: incident.kind,
  });
  return next;
}

export async function overrideRoute(
  ctx: Command,
  trip: Trip,
  input: z.output<typeof routeInput>,
  reason: string,
) {
  ctx.staff(trip.serviceId);
  if (
    terminal(trip) ||
    input.direction !== trip.route.direction ||
    input.effectiveFrom !== trip.date
  )
    conflict('A detour must match the trip date and direction.');
  const route = await buildRoute(ctx, trip.serviceId, input);
  const previous = activeRoute(trip);
  if (
    route.stops.length !== previous.stops.length ||
    route.stops.some((stop, index) => stop.stopId !== previous.stops[index]?.stopId)
  )
    conflict('Keep the trip stop order for a geometry detour. Record affected stops separately.');
  const next = {
    ...trip,
    version: trip.version + 1,
    overrides: [
      ...trip.overrides,
      { route, reason, actorId: ctx.actor.userId, occurredAt: ctx.now },
    ],
  };
  await ctx
    .collection('trips')
    .replaceOne({ _id: trip._id, institutionId: trip.institutionId }, next, ctx.options);
  await ctx.audit('trip.route.changed', trip._id, reason);
  await ctx.event('trip.route.changed', next, { overrideId: route._id });
  return next;
}
