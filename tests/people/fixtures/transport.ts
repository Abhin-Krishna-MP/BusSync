import type {
  TransportQueries,
  TripSnapshot,
} from '../../../apps/api/src/modules/assignments/transport.js';
import { conflict, localDate } from '../../../apps/api/src/modules/users/storage.js';

export const institutionId = '100000000000000000000001';
export const northId = '200000000000000000000001';
export const eastId = '200000000000000000000002';
export const libraryId = '300000000000000000000001';
export const marketId = '300000000000000000000002';
export const northTripId = '400000000000000000000001';
export const eastTripId = '400000000000000000000002';

export function createFixtureTransport(now = new Date()) {
  const date = localDate(now);
  const trips: TripSnapshot[] = [
    {
      id: northTripId,
      institutionId,
      serviceId: northId,
      direction: 'morning',
      serviceDate: date,
      status: 'ready',
      plannedStartAt: new Date(now.getTime() + 2 * 3_600_000).toISOString(),
      stopIds: [libraryId],
      presentation: {
        vehicleLabel: 'North shuttle',
        locationState: 'awaiting_gps',
        reportedDelayMinutes: 0,
      },
    },
    {
      id: eastTripId,
      institutionId,
      serviceId: eastId,
      direction: 'evening',
      serviceDate: date,
      status: 'scheduled',
      plannedStartAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(),
      stopIds: [marketId],
    },
  ];
  const services = [
    {
      id: northId,
      name: 'North Campus',
      code: 'N01',
      stops: { morning: [{ id: libraryId, name: 'Library Junction' }] },
    },
    {
      id: eastId,
      name: 'East Campus',
      code: 'E02',
      stops: { evening: [{ id: marketId, name: 'Market Road' }] },
    },
  ];
  const transport: TransportQueries = {
    async services(tenant) {
      return tenant === institutionId ? services : [];
    },
    async trip(tenant, id) {
      return trips.find((trip) => trip.institutionId === tenant && trip.id === id) ?? null;
    },
    async trips(tenant, service, date, direction) {
      return trips.filter(
        (trip) =>
          trip.institutionId === tenant &&
          trip.serviceId === service &&
          trip.serviceDate === date &&
          trip.direction === direction,
      );
    },
    async upcoming(principal) {
      return trips.filter((trip) => trip.institutionId === principal.scope.institutionId);
    },
    async driverServices(tenant, driverId, date) {
      return trips
        .filter(
          (trip) =>
            trip.institutionId === tenant &&
            trip.driverId === driverId &&
            trip.serviceDate === date,
        )
        .map(({ serviceId }) => serviceId);
    },
    async driverPostingAllowed(tenant, driverId, service) {
      return trips.some(
        (trip) =>
          trip.institutionId === tenant &&
          trip.driverId === driverId &&
          trip.serviceId === service &&
          trip.status === 'ready',
      );
    },
    async operationsOverview(tenant) {
      if (tenant !== institutionId) return null;
      return {
        measuredAt: now.toISOString(),
        vehicles: 2,
        routes: 2,
        activeTrips: trips.filter(({ status }) => status === 'in_progress').length,
        staleTrips: 0,
        disruptions: [],
      };
    },
    async boardingAllowed(trip) {
      return trips.some(
        (row) => row.id === trip.id && ['ready', 'in_progress'].includes(row.status),
      );
    },
    async validateAssignment(input) {
      if (input.occupied >= 24 && !input.acknowledgeCapacity)
        throw conflict('Review the capacity warning and acknowledge before continuing.');
      const service = services.find(({ id }) => id === input.serviceId);
      if (!service?.stops[input.direction]?.some(({ id }) => id === input.stopId))
        throw conflict('The stop is unavailable.');
    },
  };
  return { transport, trips, services };
}
