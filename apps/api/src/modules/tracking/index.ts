import type { LocationInput, LocationState } from '@busync/contracts';
import { distanceMetres, routeProgress } from '@busync/geo';
import { newId } from '../../infrastructure/mongo/transport.js';
import { conflict, type Command } from '../../workflows/transport-context.js';
import type { Fix, Trip } from '../../workflows/transport-types.js';
import { activeRoute, terminal, tripDriver } from '../trips/commands.js';

export function freshness(trip: Trip, fix: Fix | null, now = Date.now()): LocationState {
  if (terminal(trip)) return 'ended';
  if (trip.status === 'interrupted') return 'offline';
  if (!trip.tracking) return 'awaiting_gps';
  const age = now - Date.parse(fix?.capturedAt ?? trip.tracking.startedAt);
  if (age >= 90_000) return 'offline';
  if (!fix) return 'awaiting_gps';
  return age >= 45_000 ? 'stale' : 'live';
}

export function snapshot(trip: Trip, fix: Fix | null, now = Date.now()) {
  const route = activeRoute(trip);
  const state = freshness(trip, fix, now);
  const coordinate = fix && ([fix.longitude, fix.latitude] as const);
  const progress = coordinate && routeProgress(route.geometry.coordinates, coordinate);
  const active = !terminal(trip);
  const next = active ? route.stops.findIndex((_, index) => !trip.stops[index + 1]) : -1;
  const stop = route.stops[next];
  const offRoute = Boolean(state === 'live' && progress && progress.offset > 120);
  const eta =
    stop &&
    (() => {
      const scheduledAt = new Date(
        Date.parse(trip.startAt) + stop.offsetMinutes * 60_000,
      ).toISOString();
      if (state !== 'live' || !fix?.speed || fix.speed < 2 || !progress || offRoute)
        return { confidence: 'scheduled', scheduledAt };
      const target = routeProgress(route.geometry.coordinates, stop.point.coordinates);
      if (target.along < progress.along) return { confidence: 'scheduled', scheduledAt };
      const seconds = (target.along - progress.along) / Math.min(fix.speed, 20) + 20;
      return {
        confidence: 'estimated',
        scheduledAt,
        earliestAt: new Date(now + seconds * 750).toISOString(),
        latestAt: new Date(now + (seconds * 1.35 + 45) * 1000).toISOString(),
      };
    })();
  return {
    state,
    point:
      active && coordinate
        ? { coordinates: coordinate, capturedAt: fix!.capturedAt, receivedAt: fix!.receivedAt }
        : null,
    nextStop: stop ? next + 1 : null,
    eta: eta ?? null,
    offRoute,
  };
}

export async function ingest(ctx: Command, trip: Trip, records: LocationInput[]) {
  tripDriver(ctx, trip);
  const tracking = trip.tracking;
  if (trip.status !== 'in_progress' || !tracking) return conflict('Tracking session is closed.');
  const device = tracking.deviceId ?? records[0]!.deviceId;
  if (records.some((record) => record.sessionId !== tracking.id || record.deviceId !== device))
    conflict('Tracking session or device changed.');
  const { collection, options, now, institutionId } = ctx;
  const nowMs = Date.parse(now);
  const key = { _id: trip._id, institutionId };
  const previous = await collection('latestLocations').findOne(
    { ...key, sessionId: tracking.id },
    options,
  );
  let latest = previous;
  let lastSample = await collection('locationSamples').findOne(
    { institutionId, tripId: trip._id, sessionId: tracking.id },
    { ...options, sort: { capturedAt: -1 } },
  );
  let accepted = 0;
  for (const input of [...records].sort((a, b) => a.sequence - b.sequence)) {
    const captured = Date.parse(input.capturedAt);
    if (
      captured < Date.parse(tracking.startedAt) - 5000 ||
      captured < nowMs - 3_600_000 ||
      captured > nowMs + 10_000
    )
      continue;
    if (latest) {
      const seconds = (captured - Date.parse(latest.capturedAt)) / 1000;
      if (
        input.sequence <= latest.sequence ||
        seconds <= 0 ||
        distanceMetres([input.longitude, input.latitude], [latest.longitude, latest.latitude]) >
          65 * seconds + input.accuracy + latest.accuracy
      )
        continue;
    }
    latest = {
      ...input,
      ...key,
      tripId: trip._id,
      receivedAt: now,
      expiresAt: new Date(nowMs + 7 * 86_400_000),
    };
    accepted++;
    if (!lastSample || captured - Date.parse(lastSample.capturedAt) >= 60_000) {
      lastSample = { ...latest, _id: newId() };
      await collection('locationSamples').insertOne(lastSample, options);
    }
  }
  if (latest && accepted) {
    const next = {
      ...trip,
      version: trip.version + 1,
      tracking: { ...tracking, deviceId: device },
    };
    await collection('trips').replaceOne(key, next, options);
    await collection('latestLocations').replaceOne(key, latest, { ...options, upsert: true });
    const view = snapshot(next, latest, nowMs);
    await ctx.event('trip.location', next, { state: view.state, sequence: latest.sequence });
    if (view.nextStop && view.eta?.earliestAt && view.eta.latestAt && view.state === 'live') {
      const stop = activeRoute(next).stops[view.nextStop - 1]!;
      const distanceM = distanceMetres(stop.point.coordinates, [latest.longitude, latest.latitude]);
      const etaSeconds = (Date.parse(view.eta.latestAt) - nowMs) / 1000;
      if (distanceM <= 800 && etaSeconds <= 180)
        await ctx.event('trip.eta.updated', next, {
          stopId: stop.stopId,
          capturedAt: latest.capturedAt,
          distanceM,
          etaSeconds,
        });
    }
    const stop = view.nextStop && activeRoute(next).stops[view.nextStop - 1];
    if (
      stop &&
      previous &&
      view.state === 'live' &&
      latest.accuracy <= 35 &&
      previous.accuracy <= 35 &&
      Date.parse(latest.capturedAt) - Date.parse(previous.capturedAt) >= 8_000 &&
      Date.parse(latest.capturedAt) - Date.parse(previous.capturedAt) <= 45_000 &&
      distanceMetres(stop.point.coordinates, [latest.longitude, latest.latitude]) <=
        stop.radiusMetres &&
      distanceMetres(stop.point.coordinates, [previous.longitude, previous.latitude]) <=
        stop.radiusMetres
    ) {
      await ctx.event('trip.stop.approaching', next, { stopId: stop.stopId });
    }
  }
  return { accepted };
}
