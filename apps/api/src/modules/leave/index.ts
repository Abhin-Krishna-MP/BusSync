import { Router } from 'express';
import { z } from 'zod';
import {
  directionSchema,
  leaveReasonSchema,
  serviceDateSchema,
  type Principal,
  type TravelDirection,
} from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { Assignments } from '../assignments/index.js';
import type { TransportQueries, TripSnapshot } from '../assignments/transport.js';
import type { Audit } from '../audit/index.js';
import type { Manifests } from '../manifests/index.js';
import type { Users } from '../users/index.js';
import {
  actor,
  assertManage,
  conflict,
  forbidden,
  institutionOf,
  localDate,
  missing,
  newId,
  pageQuery,
  publicRow,
  requestId,
  unavailable,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';

const rangeSchema = z.strictObject({
  from: serviceDateSchema,
  to: serviceDateSchema,
  directions: z.array(directionSchema).min(1).max(2),
  reasonCategory: leaveReasonSchema.optional(),
});
const editSchema = z.strictObject({ reasonCategory: leaveReasonSchema.nullable() });
const day = 86_400_000;

interface Leave extends TenantRow {
  studentId: string;
  serviceDate: string;
  direction: TravelDirection;
  serviceId: string;
  state: 'expected' | 'not_travelling';
  reportedAt: string;
  reasonCategory?: z.infer<typeof leaveReasonSchema>;
}

export function expandDates(from: string, to: string) {
  const start = Date.parse(from);
  const difference = (Date.parse(to) - start) / day;
  if (!Number.isInteger(difference) || difference < 0 || difference > 13) {
    throw conflict('Select a date range of 1 to 14 days.');
  }
  return Array.from({ length: difference + 1 }, (_, index) =>
    new Date(start + index * day).toISOString().slice(0, 10),
  );
}

export function beforeCutoff(trips: TripSnapshot[], cutoffMinutes: number, now: Date) {
  return (
    trips.length > 0 &&
    trips.every(
      (trip) =>
        ['scheduled', 'ready'].includes(trip.status) &&
        Date.parse(trip.plannedStartAt) - cutoffMinutes * 60_000 > now.getTime(),
    )
  );
}

export function createLeave(
  storage: Storage,
  assignments: Assignments,
  manifests: Manifests,
  people: Users,
  audit: Audit,
  transport?: TransportQueries,
  now = () => new Date(),
  notifyCorrection?: (
    trip: TripSnapshot,
    recipientId: string,
    eventId: string,
    session: Transaction,
  ) => Promise<unknown>,
) {
  const leaves = storage.collection<Leave>('leaveReports', [
    { key: { institutionId: 1, studentId: 1, serviceDate: 1, direction: 1 }, unique: true },
    { key: { institutionId: 1, serviceId: 1, serviceDate: 1, direction: 1, state: 1 } },
  ]);

  async function leaveReader(trip: TripSnapshot, session: Transaction) {
    const records = await (
      await leaves()
    )
      .find(
        {
          institutionId: trip.institutionId,
          serviceDate: trip.serviceDate,
          direction: trip.direction,
          state: 'not_travelling',
        },
        { session, projection: { studentId: 1 } },
      )
      .toArray();
    return new Set(records.map(({ studentId }) => studentId));
  }

  async function tripsFor(
    institutionId: string,
    serviceId: string,
    date: string,
    direction: TravelDirection,
  ) {
    if (!transport) throw unavailable('Transport calendars have not been connected.');
    return (await transport.trips(institutionId, serviceId, date, direction)).filter(
      (trip) =>
        trip.institutionId === institutionId &&
        trip.serviceId === serviceId &&
        trip.serviceDate === date &&
        trip.direction === direction &&
        trip.status !== 'cancelled',
    );
  }

  async function save(
    principal: Principal,
    studentId: string,
    date: string,
    direction: TravelDirection,
    state: Leave['state'],
    requestId: string,
    session: Transaction,
    reasonCategory?: Leave['reasonCategory'],
    override?: { trip: TripSnapshot; reason: string },
  ) {
    const institutionId = institutionOf(principal);
    await assignments.lock(institutionId, `student:${studentId}:${direction}`, session);
    const [assignment] = await assignments.current(
      institutionId,
      studentId,
      date,
      direction,
      session,
    );
    if (!assignment || (override && override.trip.serviceId !== assignment.serviceId)) {
      throw conflict(`No eligible ${direction} assignment was found for ${date}.`);
    }
    const trips = await tripsFor(institutionId, assignment.serviceId, date, direction);
    if (
      override
        ? !trips.some(({ id, status }) => id === override.trip.id && status !== 'completed')
        : !trips.length
    ) {
      throw conflict(`No eligible ${direction} trip was found for ${date}.`);
    }
    if (
      !override &&
      !beforeCutoff(trips, (await people.settings(institutionId)).leaveCutoffMinutes, now())
    ) {
      throw conflict(`The ${direction} leave cutoff has passed for ${date}.`);
    }
    const collection = await leaves();
    const key = { institutionId, studentId, serviceDate: date, direction };
    const previous = await collection.findOne(key, { session });
    if (
      previous?.state === state &&
      previous.reasonCategory === reasonCategory &&
      previous.serviceId === assignment.serviceId
    )
      return { row: previous, trips: [] as TripSnapshot[] };
    const result = await collection.findOneAndUpdate(
      key,
      {
        $setOnInsert: { _id: newId(), ...key },
        $set: {
          state,
          serviceId: assignment.serviceId,
          reportedAt: now().toISOString(),
          ...(reasonCategory && { reasonCategory }),
        },
        ...(!reasonCategory && { $unset: { reasonCategory: '' } }),
      },
      { upsert: true, returnDocument: 'after', session },
    );
    if (!result) throw conflict('The leave report could not be saved.');
    const affected = trips.filter(({ status }) => status !== 'completed');
    for (const trip of affected) {
      await manifests.ensureTripManifest(trip, session);
    }
    const eventId = newId();
    if (override && notifyCorrection) {
      const recipients = await (
        await people.users()
      )
        .find(
          {
            institutionId,
            status: 'active',
            $or: [
              { _id: override.trip.driverId ?? '' },
              { roles: 'staff', serviceIds: assignment.serviceId, capabilities: 'leave.manage' },
            ],
          },
          { session, projection: { _id: 1 } },
        )
        .toArray();
      for (const recipient of recipients)
        await notifyCorrection(override.trip, recipient._id, eventId, session);
    }
    await audit.append(
      principal,
      override ? 'leave.override' : 'leave.updated',
      result._id,
      ['state', 'reasonCategory'],
      requestId,
      session,
      override?.reason,
    );
    return { row: result, trips: affected };
  }

  const router = Router();
  router.get('/me/leave', async (request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('student')) throw forbidden();
    const { cursor, limit } = pageQuery(request);
    const institutionId = institutionOf(principal);
    const rows = await (
      await leaves()
    )
      .find({
        institutionId,
        studentId: principal.userId,
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    const cutoff = (await people.settings(institutionId)).leaveCutoffMinutes;
    const results = await Promise.all(
      rows.slice(0, limit).map(async (row) => {
        const [assignment] = await assignments.current(
          institutionId,
          principal.userId,
          row.serviceDate,
          row.direction,
        );
        const trips =
          assignment && transport && row.serviceDate >= localDate(now())
            ? await tripsFor(institutionId, assignment.serviceId, row.serviceDate, row.direction)
            : [];
        return { ...publicRow(row), editable: beforeCutoff(trips, cutoff, now()) };
      }),
    );
    sendData(response, results, { nextCursor: rows.length > limit ? rows[limit - 1]?._id : null });
  });

  router.post('/me/leave/preview', async (request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('student')) throw forbidden();
    const input = validate(rangeSchema, request.body);
    const institutionId = institutionOf(principal);
    const cutoff = (await people.settings(institutionId)).leaveCutoffMinutes;
    const impacted = [];
    for (const date of expandDates(input.from, input.to)) {
      for (const direction of new Set(input.directions)) {
        const [assignment] = await assignments.current(
          institutionId,
          principal.userId,
          date,
          direction,
        );
        const trips = assignment
          ? await tripsFor(institutionId, assignment.serviceId, date, direction)
          : [];
        impacted.push({
          date,
          direction,
          times: trips.map(({ plannedStartAt }) => plannedStartAt),
          eligible: beforeCutoff(trips, cutoff, now()),
          assigned: !!assignment,
        });
      }
    }
    sendData(response, impacted);
  });

  router.post('/me/leave', async (request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('student')) throw forbidden();
    const input = validate(rangeSchema, request.body);
    const dates = expandDates(input.from, input.to);
    if (input.from < localDate(now()) || Date.parse(input.to) > now().getTime() + 90 * day) {
      throw conflict('Choose upcoming service dates within 90 days.');
    }
    const saved = await storage.transaction(async (session) => {
      const rows = [];
      for (const date of dates) {
        for (const direction of [...new Set(input.directions)].sort()) {
          rows.push(
            await save(
              principal,
              principal.userId,
              date,
              direction,
              'not_travelling',
              response.locals.requestId,
              session,
              input.reasonCategory,
            ),
          );
        }
      }
      return rows;
    });
    const changed = new Map(
      saved.flatMap(({ trips }) => trips.map((trip) => [trip.id, trip] as const)),
    );
    await Promise.all([...changed.values()].map(manifests.notifyUpdated));
    sendData(
      response.status(201),
      saved.map(({ row }) => publicRow(row)),
    );
  });

  const edit: import('express').RequestHandler = async (request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('student')) throw forbidden();
    const id = requestId(request.params.id);
    const cancelling = request.path.endsWith('/cancel');
    const reason = cancelling
      ? undefined
      : validate(editSchema, request.body).reasonCategory ?? undefined;
    const updated = await storage.transaction(async (session) => {
      const row = await (
        await leaves()
      ).findOne(
        { _id: id, institutionId: institutionOf(principal), studentId: principal.userId },
        { session },
      );
      if (!row) throw missing();
      if (row.state === 'expected' && cancelling) return { row, trips: [] as TripSnapshot[] };
      if (row.state !== 'not_travelling')
        throw conflict('This leave report has already been cancelled.');
      return save(
        principal,
        row.studentId,
        row.serviceDate,
        row.direction,
        cancelling ? 'expected' : 'not_travelling',
        response.locals.requestId,
        session,
        reason,
      );
    });
    await Promise.all(updated.trips.map(manifests.notifyUpdated));
    sendData(response, publicRow(updated.row));
  };
  router.patch('/me/leave/:id', edit);
  router.post('/me/leave/:id/cancel', edit);

  router.get('/trips/:id/leaves', async (request, response) => {
    const principal = actor(response);
    const trip = await manifests.authorizedTrip(
      principal,
      requestId(request.params.id),
      'leave.manage',
    );
    if (!(await manifests.hasManifest(trip))) {
      if (['completed', 'cancelled'].includes(trip.status)) throw missing();
      await storage.transaction((session) => manifests.ensureTripManifest(trip, session));
    }
    const rows = await manifests.list(trip);
    sendData(
      response,
      rows
        .filter(({ leaveState }) => leaveState === 'not_travelling')
        .map(({ studentId, stopId }) => ({ studentId, stopId, state: 'not_travelling' })),
    );
  });

  router.patch('/trips/:id/leaves/:studentId', async (request, response) => {
    const principal = actor(response);
    const trip = await manifests.authorizedTrip(
      principal,
      requestId(request.params.id),
      'leave.manage',
    );
    assertManage(principal, 'leave.manage', trip.serviceId);
    const studentId = requestId(request.params.studentId);
    const { state, reason } = validate(
      z.strictObject({
        state: z.enum(['expected', 'not_travelling']),
        reason: z.string().trim().min(3).max(240),
      }),
      request.body,
    );
    const changed = await storage.transaction((session) =>
      save(
        principal,
        studentId,
        trip.serviceDate,
        trip.direction,
        state,
        response.locals.requestId,
        session,
        undefined,
        { trip, reason },
      ),
    );
    await Promise.all(changed.trips.map(manifests.notifyUpdated));
    sendData(response, { studentId, state: changed.row.state });
  });

  return {
    router,
    leaveReader,
    initialize: leaves,
    async reported(trip: TripSnapshot, studentId: string) {
      return !!(await (
        await leaves()
      ).findOne(
        {
          institutionId: trip.institutionId,
          studentId,
          serviceDate: trip.serviceDate,
          direction: trip.direction,
          state: 'not_travelling',
        },
        { projection: { _id: 1 } },
      ));
    },
  };
}
