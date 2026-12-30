import { newId } from '../../infrastructure/mongo/transport.js';
import { conflict, denied, missing, type Command } from '../../workflows/transport-context.js';
import type { Trip } from '../../workflows/transport-types.js';
import { journeyTimes, runsOn } from '../schedules/rules.js';
import { checkResources } from '../schedules/commands.js';

export const terminal = (trip: Trip) => trip.status === 'cancelled' || trip.status === 'completed';

async function checkTripOverlap(ctx: Command, trip: Trip) {
  const booked = await ctx
    .collection('trips')
    .findOne(
      {
        institutionId: trip.institutionId,
        _id: { $ne: trip._id },
        startAt: { $lt: trip.endAt },
        endAt: { $gt: trip.startAt },
        status: { $nin: ['cancelled', 'completed'] },
        $or: [{ driverId: trip.driverId }, { vehicleId: trip.vehicleId }],
      },
      ctx.options,
    );
  if (booked) conflict('Driver or vehicle is already assigned to an overlapping trip.');
}

export async function generateTrip(ctx: Command, scheduleId: string, date: string) {
  const { collection, institutionId, options } = ctx;
  const schedule =
    (await collection('schedules').findOne({ institutionId, _id: scheduleId }, options)) ??
    missing();
  ctx.staff(schedule.serviceId);
  const key = { institutionId, scheduleId, date };
  const existing = await collection('trips').findOne(key, options);
  if (existing) return existing;
  const { serviceId, direction, driverId, vehicleId } = schedule;
  const exception = await collection('calendarExceptions').findOne(key, options);
  if (exception?.cancelled || (!exception && !runsOn(schedule, date)))
    conflict('This schedule does not run on the requested date.');
  if (
    !(await collection('services').findOne(
      { institutionId, _id: serviceId, archived: { $ne: true } },
      options,
    ))
  )
    missing();
  await checkResources(ctx, driverId, vehicleId);
  const route =
    (await collection('routeVersions').findOne(
      { institutionId, serviceId, direction, published: true, effectiveFrom: { $lte: date } },
      { ...options, sort: { effectiveFrom: -1 } },
    )) ?? conflict('Publish a route effective on that date first.');
  if (route.stops.at(-1)!.offsetMinutes > schedule.durationMinutes)
    conflict('Schedule duration must cover the final stop.');
  const trip: Trip = {
    ...key,
    _id: newId(),
    serviceId,
    driverId,
    vehicleId,
    route,
    version: 1,
    ...journeyTimes(date, exception?.startTime ?? schedule.startTime, schedule.durationMinutes),
    status: 'scheduled',
    overrides: [],
    stops: {},
  };
  await checkTripOverlap(ctx, trip);
  await collection('trips').insertOne(trip, options);
  await ctx.partners().ensureTripManifest(trip, options.session);
  await ctx.event('trip.status.changed', trip, { status: trip.status });
  return trip;
}

export function tripDriver(ctx: Command, trip: Trip) {
  if (!ctx.actor.roles.includes('driver') || ctx.actor.userId !== trip.driverId) denied();
}

export const activeRoute = (trip: Trip) => trip.overrides.at(-1)?.route ?? trip.route;

export async function updateTrip(
  ctx: Command,
  trip: Trip,
  action: string,
  input: { reason?: string; deviceId?: string; vehicleId?: string; driverId?: string },
) {
  const next: Trip = { ...trip, version: trip.version + 1 };
  const reason = input.reason ?? action;
  let event = 'trip.status.changed';
  if (
    action === 'ready' ||
    action === 'cancel' ||
    action === 'interrupt' ||
    action === 'assign-vehicle' ||
    action === 'resume'
  )
    ctx.staff(trip.serviceId);
  else tripDriver(ctx, trip);

  switch (action) {
    case 'ready':
      if (trip.status !== 'scheduled') conflict('Only a scheduled trip can be prepared.');
      next.status = 'ready';
      break;
    case 'start':
    case 'resume':
      if (trip.status !== (action === 'start' ? 'ready' : 'interrupted'))
        conflict('Trip cannot start in its current state.');
      if (
        action === 'start' &&
        trip.date !== new Date(Date.now() + 19_800_000).toISOString().slice(0, 10)
      )
        conflict('The trip must start on its service date.');
      await checkResources(ctx, trip.driverId, trip.vehicleId);
      if (
        await ctx
          .collection('trips')
          .findOne(
            {
              institutionId: trip.institutionId,
              status: 'in_progress',
              $or: [{ driverId: trip.driverId }, { vehicleId: trip.vehicleId }],
            },
            ctx.options,
          )
      )
        conflict('The driver or vehicle is already on an active trip.');
      next.status = 'in_progress';
      next.tracking = {
        id: newId(),
        startedAt: ctx.now,
        ...(input.deviceId && { deviceId: input.deviceId }),
      };
      await ctx.partners().ensureTripManifest(next, ctx.options.session);
      event = 'trip.started';
      break;
    case 'end':
      if (trip.status !== 'in_progress') conflict('Only an active trip can end.');
      next.status = 'completed';
      delete next.tracking;
      event = 'trip.completed';
      break;
    case 'cancel':
      if (!['scheduled', 'ready', 'interrupted'].includes(trip.status))
        conflict('Interrupt an active trip before cancelling.');
      next.status = 'cancelled';
      delete next.tracking;
      break;
    case 'interrupt':
      if (trip.status !== 'in_progress') conflict('Only an active trip can be interrupted.');
      next.status = 'interrupted';
      delete next.tracking;
      break;
    case 'assign-vehicle':
      if (terminal(trip) || trip.status === 'in_progress')
        conflict('Interrupt the trip before replacing active resources.');
      next.driverId = input.driverId ?? trip.driverId;
      next.vehicleId = input.vehicleId ?? trip.vehicleId;
      await checkResources(ctx, next.driverId, next.vehicleId);
      await checkTripOverlap(ctx, next);
      event = 'trip.vehicle.changed';
      break;
    default:
      return missing();
  }
  await ctx
    .collection('trips')
    .replaceOne({ _id: trip._id, institutionId: trip.institutionId }, next, ctx.options);
  if (terminal(next)) await ctx.partners().finalizeTripManifest(next, ctx.options.session);
  await ctx.audit(event, trip._id, reason);
  await ctx.event(event, next, {
    status: next.status,
    ...(input.reason && { reason: input.reason }),
  });
  return next;
}

export async function recordStop(
  ctx: Command,
  trip: Trip,
  sequence: number,
  state: 'arrived' | 'skipped',
  reason: string,
) {
  if (ctx.actor.roles.includes('driver') && ctx.actor.userId === trip.driverId) {
    if (trip.status !== 'in_progress' || trip.stops[sequence])
      conflict('Ask transport staff to correct an existing stop event.');
  } else ctx.staff(trip.serviceId);
  const stop = activeRoute(trip).stops[sequence - 1];
  if (!stop) return missing();
  if (trip.status !== 'in_progress' && trip.status !== 'completed' && trip.status !== 'interrupted')
    conflict('This trip has not started.');
  const next = {
    ...trip,
    version: trip.version + 1,
    stops: { ...trip.stops, [sequence]: { state, at: ctx.now } },
  };
  await ctx
    .collection('trips')
    .replaceOne({ _id: trip._id, institutionId: trip.institutionId }, next, ctx.options);
  await ctx
    .collection('tripStopEvents')
    .insertOne(
      {
        _id: newId(),
        institutionId: trip.institutionId,
        tripId: trip._id,
        sequence,
        state,
        reason,
        actorId: ctx.actor.userId,
        occurredAt: ctx.now,
      },
      ctx.options,
    );
  await ctx.audit('trip.stop.updated', trip._id, reason);
  await ctx.event('trip.stop.updated', next, { sequence, stopId: stop.stopId, state });
  return next;
}
