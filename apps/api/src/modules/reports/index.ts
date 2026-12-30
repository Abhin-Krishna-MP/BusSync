import { Router } from 'express';
import { z } from 'zod';
import {
  directionSchema,
  entityIdSchema,
  journeyPresentationSchema,
  operationsPresentationSchema,
  serviceDateSchema,
  tripStatusSchema,
} from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { TransportQueries, TripSnapshot } from '../assignments/transport.js';
import type { Audit } from '../audit/index.js';
import { canReadManifest, type Manifests } from '../manifests/index.js';
import { csvCell } from '../users/csv.js';
import type { Notifications } from '../notifications/index.js';
import type { Users } from '../users/index.js';
import {
  actor,
  assertManage,
  conflict,
  forbidden,
  institutionOf,
  localDate,
  type Storage,
} from '../users/storage.js';

const range = z.strictObject({
  from: serviceDateSchema,
  to: serviceDateSchema,
  serviceId: entityIdSchema.optional(),
  direction: directionSchema.optional(),
  status: tripStatusSchema.optional(),
});

export function createReports(
  storage: Storage,
  people: Users,
  manifests: Manifests,
  audit: Audit,
  notifications: Notifications,
  transport?: TransportQueries,
) {
  const router = Router();

  async function getReport(principal: ReturnType<typeof actor>, input: z.infer<typeof range>) {
    assertManage(principal, 'reports.view', input.serviceId);
    const days = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000;
    if (days < 0 || days > 30) throw conflict('Choose a reporting period of 1 to 31 days.');
    const institutionId = institutionOf(principal);
    if (!transport) return { connected: false, rows: [] };
    const admin = principal.roles.includes('admin');
    const services = (await transport.services(institutionId)).filter(
      (service) =>
        (!input.serviceId || service.id === input.serviceId) &&
        (admin || principal.scope.serviceIds.includes(service.id)),
    );
    const trips: { service: string; trip: TripSnapshot }[] = [];
    if (transport.reportTrips) {
      const selected = new Map(services.map((service) => [service.id, service.name]));
      const snapshots = await transport.reportTrips(institutionId, {
        ...input,
        serviceIds: [...selected.keys()],
      });
      for (const trip of snapshots) {
        const service = selected.get(trip.serviceId);
        if (
          trip.institutionId === institutionId &&
          service &&
          trip.serviceDate >= input.from &&
          trip.serviceDate <= input.to &&
          (!input.direction || trip.direction === input.direction)
        )
          trips.push({ service, trip });
      }
    } else {
      const maxQueries = services.length * (days + 1) * (input.direction ? 1 : 2);
      if (maxQueries > 60)
        throw conflict('Narrow the date range or select one service for this report.');
      for (const service of services) {
        for (let i = 0; i <= days; i++) {
          const date = new Date(Date.parse(input.from) + i * 86_400_000).toISOString().slice(0, 10);
          for (const direction of input.direction
            ? [input.direction]
            : (['morning', 'evening'] as const)) {
            for (const trip of await transport.trips(institutionId, service.id, date, direction)) {
              if (
                trip.institutionId === institutionId &&
                trip.serviceId === service.id &&
                trip.serviceDate === date &&
                trip.direction === direction
              )
                trips.push({ service: service.name, trip });
            }
          }
        }
      }
    }
    const matching = trips.filter(({ trip }) => !input.status || trip.status === input.status);
    if (matching.length > 500) throw conflict('Narrow the report to at most 500 journeys.');
    matching.sort((a, b) => b.trip.plannedStartAt.localeCompare(a.trip.plannedStartAt));
    const summaries = await manifests.summariesFor(
      institutionId,
      matching.map(({ trip }) => trip.id),
    );
    const rows = matching.map(({ service, trip }) => {
      const details = journeyPresentationSchema.safeParse(trip.presentation);
      return {
        tripId: trip.id,
        service,
        date: trip.serviceDate,
        direction: trip.direction,
        status: trip.status,
        counts: summaries.get(trip.id) ?? null,
        delayMinutes: details.data?.reportedDelayMinutes ?? null,
        locationState: details.data?.locationState ?? null,
        disruptionState: details.data?.disruptionState ?? null,
      };
    });
    return { connected: true, rows };
  }

  router.get('/trips-for-manifest', async (request, response) => {
    const principal = actor(response);
    const params = validate(
      z.strictObject({
        date: serviceDateSchema,
        serviceId: entityIdSchema,
        direction: directionSchema,
      }),
      request.query,
    );
    if (!canReadManifest(principal, params.serviceId)) throw forbidden();
    const institutionId = institutionOf(principal);
    const rows =
      (await transport?.trips(institutionId, params.serviceId, params.date, params.direction)) ??
      [];
    sendData(response, {
      connected: !!transport,
      trips: rows.filter(
        (trip) =>
          trip.institutionId === institutionId &&
          trip.serviceId === params.serviceId &&
          trip.serviceDate === params.date &&
          trip.direction === params.direction,
      ),
    });
  });

  router.get('/reports/fleet', async (request, response) => {
    sendData(response, await getReport(actor(response), validate(range, request.query)));
  });

  router.post('/reports/exports', async (request, response) => {
    const principal = actor(response);
    const report = await getReport(principal, validate(range, request.body));
    if (!report.connected) throw conflict('Connect transport data before exporting this report.');
    const header = [
      'Service',
      'Service date',
      'Direction',
      'Trip status',
      'Reported delay (minutes)',
      'Location state',
      'Disruption state',
      'Expected',
      'Reported non-travel',
      'Boarded',
      'Not boarded',
      'Unconfirmed',
    ];
    const csv = [
      header,
      ...report.rows.map((row) => [
        row.service,
        row.date,
        row.direction,
        row.status,
        row.delayMinutes ?? '',
        row.locationState ?? '',
        row.disruptionState ?? '',
        row.counts?.expected ?? '',
        row.counts?.notTravelling ?? '',
        row.counts?.boarded ?? '',
        row.counts?.notBoarded ?? '',
        row.counts?.unconfirmed ?? '',
      ]),
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n');
    await storage.transaction((session) =>
      audit.append(
        principal,
        'reports.exported',
        institutionOf(principal),
        ['tripAggregates'],
        response.locals.requestId,
        session,
      ),
    );
    sendData(response, { filename: 'busync-operations.csv', csv, rows: report.rows.length });
  });

  router.get('/admin/overview', async (_request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('admin')) throw forbidden();
    const institutionId = institutionOf(principal);
    const db = await people.users();
    const [users, invited, services, transportOverview, delivery] = await Promise.all([
      db.countDocuments({ institutionId, status: 'active' }),
      db.countDocuments({ institutionId, status: 'invited' }),
      transport?.services(institutionId),
      transport?.operationsOverview?.(institutionId),
      notifications.deliverySummary(institutionId),
    ]);
    sendData(response, {
      users,
      invited,
      services: services?.length ?? null,
      date: localDate(),
      transport: operationsPresentationSchema.safeParse(transportOverview).data ?? null,
      delivery,
    });
  });

  return { router };
}
