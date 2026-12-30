import type { TransportQueries, TripSnapshot } from '../modules/assignments/transport.js';
import type { TransportMongo } from '../infrastructure/mongo/transport.js';
import { distanceMetres } from '@busync/geo';
import { activeRoute } from '../modules/trips/commands.js';
import { localDate } from '../modules/users/storage.js';
import { conflict, missing } from './transport-context.js';
import type { Trip } from './transport-types.js';

export function tripSnapshot(trip: Trip): TripSnapshot {
  return {
    id: trip._id,
    institutionId: trip.institutionId,
    serviceId: trip.serviceId,
    driverId: trip.driverId,
    serviceDate: trip.date,
    direction: trip.route.direction,
    status: trip.status,
    plannedStartAt: trip.startAt,
    stopIds: activeRoute(trip).stops.map((stop) => stop.stopId),
  };
}

export function transportQueries(store: TransportMongo): TransportQueries {
  return {
    async services(institutionId) {
      const { collection } = await store.open();
      const rows = await collection('services')
        .find({ institutionId, archived: { $ne: true } })
        .sort({ code: 1 })
        .toArray();
      const date = localDate();
      const versions = await collection('routeVersions')
        .find({ institutionId, published: true })
        .sort({ effectiveFrom: -1 })
        .toArray();
      return rows.map(({ _id, name, code }) => {
        const stops: Awaited<ReturnType<TransportQueries['services']>>[number]['stops'] = {};
        for (const direction of ['morning', 'evening'] as const) {
          const candidates = versions.filter(
            (route) => route.serviceId === _id && route.direction === direction,
          );
          const route =
            candidates.find((route) => route.effectiveFrom <= date) ?? candidates.at(-1);
          if (route)
            stops[direction] = route.stops.map((stop) => ({ id: stop.stopId, name: stop.name }));
        }
        return { id: _id, name, code, stops };
      });
    },
    async trip(institutionId, _id) {
      const { collection } = await store.open();
      const trip = await collection('trips').findOne({ institutionId, _id });
      return trip && tripSnapshot(trip);
    },
    async trips(institutionId, serviceId, date, direction) {
      const { collection } = await store.open();
      return (
        await collection('trips')
          .find({ institutionId, serviceId, date, 'route.direction': direction })
          .toArray()
      ).map(tripSnapshot);
    },
    async reportTrips(institutionId, input) {
      const { collection } = await store.open();
      return (
        await collection('trips')
          .find({
            institutionId,
            serviceId: { $in: input.serviceIds },
            date: { $gte: input.from, $lte: input.to },
            ...(input.direction && { 'route.direction': input.direction }),
          })
          .sort({ date: 1 })
          .limit(5000)
          .toArray()
      ).map(tripSnapshot);
    },
    async upcoming(actor) {
      const { collection } = await store.open();
      return (
        await collection('trips')
          .find({
            institutionId: actor.scope.institutionId,
            date: { $gte: localDate() },
            ...(actor.roles.includes('admin')
              ? {}
              : { serviceId: { $in: actor.scope.serviceIds } }),
          })
          .sort({ startAt: 1 })
          .limit(100)
          .toArray()
      ).map(tripSnapshot);
    },
    async driverServices(institutionId, driverId, date) {
      const { collection } = await store.open();
      return collection('trips').distinct('serviceId', {
        institutionId,
        driverId,
        date,
        status: { $nin: ['completed', 'cancelled'] },
      });
    },
    async boardingAllowed(trip) {
      const { collection } = await store.open();
      const current = await collection('trips').findOne({
        institutionId: trip.institutionId,
        _id: trip.id,
        status: 'in_progress',
      });
      if (!current?.tracking) return false;
      const fix = await collection('latestLocations').findOne({
        _id: trip.id,
        institutionId: trip.institutionId,
        sessionId: current.tracking.id,
      });
      return Boolean(
        fix &&
          fix.speed !== undefined &&
          fix.speed <= 1 &&
          fix.accuracy <= 35 &&
          Date.now() - Date.parse(fix.capturedAt) <= 45_000 &&
          activeRoute(current).stops.some(
            (stop) =>
              distanceMetres(stop.point.coordinates, [fix.longitude, fix.latitude]) <=
              stop.radiusMetres,
          ),
      );
    },
    async validateAssignment(input) {
      const { collection } = await store.open();
      const key = { institutionId: input.institutionId, serviceId: input.serviceId };
      const options = { session: input.session };
      if (
        !(await collection('services').findOne(
          { institutionId: input.institutionId, _id: input.serviceId, archived: { $ne: true } },
          options,
        ))
      )
        missing();
      const routeFilter = { ...key, direction: input.direction, published: true };
      const current = await collection('routeVersions').findOne(
        { ...routeFilter, effectiveFrom: { $lte: input.activeFrom } },
        { ...options, sort: { effectiveFrom: -1 } },
      );
      const later = await collection('routeVersions')
        .find(
          {
            ...routeFilter,
            effectiveFrom: {
              $gt: input.activeFrom,
              ...(input.activeTo && { $lte: input.activeTo }),
            },
          },
          options,
        )
        .toArray();
      if (
        !current ||
        [current, ...later].some(
          (route) => !route.stops.some((stop) => stop.stopId === input.stopId),
        )
      )
        conflict('The selected stop is unavailable during the assignment.');
      const schedules = await collection('schedules')
        .find(
          {
            ...key,
            direction: input.direction,
            $or: [
              { effectiveThrough: { $exists: false } },
              { effectiveThrough: { $gte: input.activeFrom } },
            ],
            ...(input.activeTo && { effectiveFrom: { $lte: input.activeTo } }),
          },
          options,
        )
        .toArray();
      if (!schedules.length) conflict('No valid schedule covers this assignment.');
      const vehicles = await collection('vehicles')
        .find(
          {
            institutionId: input.institutionId,
            archived: { $ne: true },
            _id: { $in: schedules.map((schedule) => schedule.vehicleId) },
          },
          options,
        )
        .toArray();
      if (
        schedules.some(
          (schedule) => !vehicles.some((vehicle) => vehicle._id === schedule.vehicleId),
        )
      )
        conflict('A schedule has no available vehicle record.');
      if (
        !input.acknowledgeCapacity &&
        vehicles.some((vehicle) => input.occupied >= vehicle.capacity)
      )
        conflict('Scheduled vehicle capacity requires staff acknowledgement.');
    },
  };
}
