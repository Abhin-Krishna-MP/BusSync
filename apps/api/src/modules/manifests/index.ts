import { Router } from 'express';
import { z } from 'zod';
import {
  boardingStateSchema,
  type BoardingState,
  type LeaveState,
  type Principal,
} from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { Assignment, Assignments } from '../assignments/index.js';
import type { TransportQueries, TripSnapshot } from '../assignments/transport.js';
import type { Audit } from '../audit/index.js';
import type { Emit } from '../communities/index.js';
import type { Users } from '../users/index.js';
import {
  actor,
  canManage,
  conflict,
  forbidden,
  institutionOf,
  missing,
  newId,
  requestId,
  unavailable,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';

interface ManifestRow extends TenantRow {
  tripId: string;
  studentId: string;
  assignmentId: string;
  stopId: string;
  name: string;
  leaveState: LeaveState;
  boardingState: BoardingState;
  version: number;
  removed?: boolean;
}

interface ManifestHeader extends TenantRow {
  tripId: string;
  serviceId: string;
  serviceDate: string;
  direction: TripSnapshot['direction'];
  finalizedAt?: string;
  revision?: number;
}

export function counts(rows: Pick<ManifestRow, 'leaveState' | 'boardingState'>[]) {
  const result = { expected: 0, notTravelling: 0, unconfirmed: 0, boarded: 0, notBoarded: 0 };
  for (const row of rows) {
    if (row.leaveState === 'expected') result.expected++;
    else result.notTravelling++;
    if (row.boardingState === 'boarded') result.boarded++;
    else if (row.boardingState === 'not_boarded') result.notBoarded++;
    else result.unconfirmed++;
  }
  return result;
}

export function canReadManifest(principal: Principal, serviceId: string) {
  return (
    canManage(principal, 'attendance.manage', serviceId) ||
    canManage(principal, 'leave.manage', serviceId)
  );
}

export function createManifests(
  storage: Storage,
  assignments: Assignments,
  people: Users,
  audit: Audit,
  transport?: TransportQueries,
  emit?: Emit,
) {
  const headers = storage.collection<ManifestHeader>('tripManifestHeaders', [
    { key: { institutionId: 1, tripId: 1 }, unique: true },
    { key: { institutionId: 1, serviceId: 1, direction: 1, serviceDate: 1 } },
  ]);
  const rows = storage.collection<ManifestRow>('tripManifests', [
    { key: { institutionId: 1, tripId: 1, studentId: 1 }, unique: true },
    { key: { institutionId: 1, tripId: 1, removed: 1, stopId: 1 } },
  ]);
  let onLeave = async (_trip: TripSnapshot, _session: Transaction): Promise<Set<string>> => {
    void _trip;
    void _session;
    return new Set();
  };

  async function notifyUpdated(trip: TripSnapshot) {
    if (!emit) return;
    const header = await (
      await headers()
    ).findOne(
      { institutionId: trip.institutionId, tripId: trip.id },
      { projection: { revision: 1 } },
    );
    const revision = Math.max(1, header?.revision ?? 0);
    await emit({
      eventId: `manifest:${trip.id}:${revision}`,
      type: 'manifest.updated',
      version: revision,
      occurredAt: new Date().toISOString(),
      scope: { institutionId: trip.institutionId, serviceId: trip.serviceId, tripId: trip.id },
      data: { tripId: trip.id },
    });
  }

  async function sync(trip: TripSnapshot, session: Transaction) {
    const { institutionId, id: tripId, serviceId, serviceDate, direction } = trip;
    const headerCollection = await headers();
    await headerCollection.updateOne(
      { institutionId, tripId },
      {
        $setOnInsert: { _id: newId(), institutionId, tripId, serviceId, serviceDate, direction },
      },
      { session, upsert: true },
    );
    const header = await headerCollection.findOne({ institutionId, tripId }, { session });
    if (header?.finalizedAt) return;
    const assigned = await assignments.roster(
      institutionId,
      serviceId,
      serviceDate,
      direction,
      session,
    );
    const users = await (
      await people.users()
    )
      .find(
        {
          institutionId,
          _id: { $in: assigned.map(({ studentId }) => studentId) },
          roles: 'student',
          status: { $ne: 'disabled' },
        },
        { session, projection: { name: 1 } },
      )
      .toArray();
    const names = new Map(users.map((user) => [user._id, user.name]));
    const leave = await onLeave(trip, session);
    const collection = await rows();
    const current = await collection.find({ institutionId, tripId }, { session }).toArray();
    const known = new Map(current.map((entry) => [entry.studentId, entry]));
    const retained = new Set<string>();
    let changed = false;
    for (const assignment of assigned) {
      const { studentId, stopId } = assignment;
      const name = names.get(studentId);
      if (!name) continue;
      retained.add(studentId);
      const prior = known.get(studentId);
      const leaveState = leave.has(studentId) ? 'not_travelling' : 'expected';
      // A reassignment must not overwrite the stop where attendance was recorded.
      const assignmentId =
        prior && prior.boardingState !== 'unconfirmed' ? prior.assignmentId : assignment._id;
      const manifestStopId = prior && prior.boardingState !== 'unconfirmed' ? prior.stopId : stopId;
      if (
        prior &&
        !prior.removed &&
        prior.assignmentId === assignmentId &&
        prior.stopId === manifestStopId &&
        prior.leaveState === leaveState &&
        prior.name === name
      )
        continue;
      changed = true;
      await collection.updateOne(
        { institutionId, tripId, studentId },
        {
          $setOnInsert: {
            _id: newId(),
            institutionId,
            tripId,
            studentId,
            boardingState: 'unconfirmed',
          },
          $set: { assignmentId, stopId: manifestStopId, name, leaveState, removed: false },
          $inc: { version: 1 },
        },
        { upsert: true, session },
      );
    }
    const removed = current.filter(
      (entry) =>
        !retained.has(entry.studentId) && !entry.removed && entry.boardingState === 'unconfirmed',
    );
    if (removed.length)
      await collection.updateMany(
        { institutionId, _id: { $in: removed.map(({ _id }) => _id) } },
        { $set: { removed: true }, $inc: { version: 1 } },
        { session },
      );
    if (changed || removed.length) {
      await headerCollection.updateOne(
        { institutionId, tripId },
        { $inc: { revision: 1 } },
        { session },
      );
    }
  }

  async function ensureTripManifest(trip: TripSnapshot, session: Transaction) {
    await assignments.lock(
      trip.institutionId,
      `service:${trip.serviceId}:${trip.direction}`,
      session,
    );
    await sync(trip, session);
  }

  async function finalizeTripManifest(trip: TripSnapshot, session: Transaction) {
    await ensureTripManifest(trip, session);
    await (
      await headers()
    ).updateOne(
      {
        institutionId: trip.institutionId,
        tripId: trip.id,
        finalizedAt: { $exists: false },
      },
      { $set: { finalizedAt: new Date().toISOString() } },
      { session },
    );
  }

  async function reconcile(assignment: Assignment, session: Transaction) {
    if (!transport) return;
    const affected = await (
      await headers()
    )
      .find(
        {
          institutionId: assignment.institutionId,
          serviceId: assignment.serviceId,
          direction: assignment.direction,
          serviceDate: { $gte: assignment.activeFrom },
          finalizedAt: { $exists: false },
        },
        { session },
      )
      .toArray();
    for (const header of affected) {
      const trip = await transport.trip(header.institutionId, header.tripId);
      if (trip && !['completed', 'cancelled'].includes(trip.status)) await sync(trip, session);
    }
  }

  async function authorizedTrip(
    principal: Principal,
    id: string,
    capability: 'attendance.manage' | 'leave.manage' | 'read' = 'attendance.manage',
    session?: Transaction,
  ) {
    if (!transport) throw unavailable('Transport trips have not been connected.');
    const institutionId = institutionOf(principal);
    const trip = await transport.trip(institutionId, id, session);
    if (!trip || trip.institutionId !== institutionId) throw missing();
    const assignedDriver = principal.roles.includes('driver') && trip.driverId === principal.userId;
    const scoped =
      capability === 'read'
        ? canReadManifest(principal, trip.serviceId)
        : canManage(principal, capability, trip.serviceId);
    if (!assignedDriver && !scoped) throw forbidden();
    return trip;
  }

  async function list(trip: TripSnapshot, stopId?: string) {
    return (await rows())
      .find({
        institutionId: trip.institutionId,
        tripId: trip.id,
        removed: { $ne: true },
        ...(stopId && { stopId }),
      })
      .sort({ stopId: 1, name: 1, studentId: 1 })
      .toArray();
  }

  async function summariesFor(institutionId: string, tripIds: string[]) {
    const existing = await (
      await headers()
    ).distinct('tripId', {
      institutionId,
      tripId: { $in: tripIds },
    });
    const summaries = new Map(existing.map((id) => [id, counts([])]));
    if (!existing.length) return summaries;
    const condition = (field: string, value: string) => ({
      $sum: { $cond: [{ $eq: [field, value] }, 1, 0] },
    });
    type Totals = ReturnType<typeof counts>;
    const entries = await (
      await rows()
    )
      .aggregate<Totals & { _id: string }>([
        { $match: { institutionId, tripId: { $in: existing }, removed: { $ne: true } } },
        {
          $group: {
            _id: '$tripId',
            expected: condition('$leaveState', 'expected'),
            notTravelling: condition('$leaveState', 'not_travelling'),
            boarded: condition('$boardingState', 'boarded'),
            notBoarded: condition('$boardingState', 'not_boarded'),
            unconfirmed: condition('$boardingState', 'unconfirmed'),
          },
        },
      ])
      .toArray();
    for (const { _id, ...entry } of entries) summaries.set(_id, entry);
    return summaries;
  }

  const router = Router();
  router.get('/trips/:id/manifest', async (request, response) => {
    const principal = actor(response);
    const trip = await authorizedTrip(principal, requestId(request.params.id), 'read');
    const stop = request.query.stopId === undefined ? undefined : requestId(request.query.stopId);
    const header = await (
      await headers()
    ).findOne({ institutionId: trip.institutionId, tripId: trip.id });
    if (!header) {
      if (['completed', 'cancelled'].includes(trip.status)) throw missing();
      await storage.transaction((session) => ensureTripManifest(trip, session));
    }
    const entries = await list(trip, stop);
    sendData(response, {
      trip,
      finalized: !!header?.finalizedAt || ['completed', 'cancelled'].includes(trip.status),
      counts: counts(entries),
      rows: entries.map(({ studentId, stopId, name, leaveState, boardingState, version }) => ({
        studentId,
        stopId,
        name:
          principal.roles.includes('driver') &&
          !canManage(principal, 'attendance.manage', trip.serviceId)
            ? name
                .split(/\s+/)
                .map((part, index) => (index === 0 ? part : `${part[0]}.`))
                .join(' ')
            : name,
        leaveState,
        boardingState,
        version,
      })),
    });
  });

  router.patch('/trips/:id/manifest/:studentId', async (request, response) => {
    const principal = actor(response);
    const trip = await authorizedTrip(principal, requestId(request.params.id));
    const studentId = requestId(request.params.studentId);
    const { boardingState, version, reason } = validate(
      z.strictObject({
        boardingState: boardingStateSchema.exclude(['unconfirmed']),
        version: z.number().int().min(1),
        reason: z.string().trim().min(3).max(240).optional(),
      }),
      request.body,
    );
    if (
      !transport ||
      !['ready', 'in_progress', 'interrupted'].includes(trip.status) ||
      !(await transport.boardingAllowed(trip))
    ) {
      throw conflict(
        'Boarding can be recorded only while the vehicle is safely stopped on an open trip.',
      );
    }
    const updated = await storage.transaction(async (session) => {
      await assignments.lock(
        trip.institutionId,
        `service:${trip.serviceId}:${trip.direction}`,
        session,
      );
      const current = await authorizedTrip(principal, trip.id, 'attendance.manage', session);
      if (
        current.serviceId !== trip.serviceId ||
        current.direction !== trip.direction ||
        !['ready', 'in_progress', 'interrupted'].includes(current.status) ||
        !(await transport.boardingAllowed(current, session))
      ) {
        throw conflict('The vehicle is no longer available for boarding updates.');
      }
      if (
        await (
          await headers()
        ).findOne(
          { institutionId: trip.institutionId, tripId: trip.id, finalizedAt: { $exists: true } },
          { session },
        )
      )
        throw conflict('The manifest is finalized.');
      const collection = await rows();
      const filter = {
        institutionId: trip.institutionId,
        tripId: trip.id,
        studentId,
        removed: { $ne: true },
      };
      const existing = await collection.findOne(filter, { session });
      if (!existing) throw missing();
      if (existing.boardingState === boardingState) return existing;
      if (existing.version !== version)
        throw conflict('This manifest changed. Refresh it and try again.');
      if (existing.boardingState !== 'unconfirmed' && !reason)
        throw conflict('Provide a reason for the correction.');
      const result = await collection.findOneAndUpdate(
        { ...filter, version },
        {
          $set: { boardingState },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!result) throw conflict('This manifest changed. Refresh it and try again.');
      await (
        await headers()
      ).updateOne(
        { institutionId: trip.institutionId, tripId: trip.id },
        { $inc: { revision: 1 } },
        { session },
      );
      await audit.append(
        principal,
        'manifest.boarding',
        existing._id,
        [`boardingState:${existing.boardingState}→${boardingState}`],
        response.locals.requestId,
        session,
        reason,
      );
      return result;
    });
    await notifyUpdated(trip);
    sendData(response, {
      studentId,
      boardingState: updated.boardingState,
      leaveState: updated.leaveState,
      version: updated.version,
    });
  });

  return {
    router,
    ensureTripManifest,
    finalizeTripManifest,
    reconcile,
    authorizedTrip,
    notifyUpdated,
    list,
    summariesFor,
    async hasManifest(trip: TripSnapshot) {
      return !!(await (
        await headers()
      ).findOne(
        { institutionId: trip.institutionId, tripId: trip.id },
        { projection: { _id: 1 } },
      ));
    },
    initialize: [headers, rows],
    setLeaveReader(reader: typeof onLeave) {
      onLeave = reader;
    },
  };
}

export type Manifests = ReturnType<typeof createManifests>;
