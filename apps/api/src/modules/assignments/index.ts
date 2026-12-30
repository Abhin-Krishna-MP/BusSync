import { Router } from 'express';
import { z } from 'zod';
import {
  directionSchema,
  entityIdSchema,
  journeyPresentationSchema,
  serviceDateSchema,
  type Principal,
  type TravelDirection,
} from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { Audit } from '../audit/index.js';
import type { AccessEvents } from '../auth/access-events.js';
import type { Users } from '../users/index.js';
import {
  actor,
  assertManage,
  canManage,
  conflict,
  forbidden,
  institutionOf,
  localDate,
  missing,
  newId,
  pageQuery,
  publicRow,
  requestId,
  scopeFilter,
  sendPage,
  unavailable,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';
import type { TransportQueries } from './transport.js';

const destinationSchema = z.strictObject({
  serviceId: entityIdSchema,
  stopId: entityIdSchema,
  direction: directionSchema,
});
const inputSchema = destinationSchema.extend({
  activeFrom: serviceDateSchema,
  activeTo: serviceDateSchema.optional(),
  acknowledgeCapacity: z.boolean().default(false),
  reason: z.string().trim().min(3).max(240),
});
const assignmentInput = inputSchema.extend({ studentId: entityIdSchema });
const requestInput = destinationSchema.extend({
  effectiveDate: serviceDateSchema,
  note: z.string().trim().max(240).optional(),
});
const decisionSchema = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().min(3).max(240),
  acknowledgeCapacity: z.boolean().default(false),
});

export interface Assignment extends TenantRow {
  studentId: string;
  serviceId: string;
  direction: TravelDirection;
  stopId: string;
  activeFrom: string;
  activeTo?: string;
  archived?: boolean;
  archivedAt?: string;
}
interface Change extends TenantRow {
  studentId: string;
  serviceId: string;
  stopId: string;
  direction: TravelDirection;
  effectiveDate: string;
  state: 'submitted' | 'approved' | 'rejected' | 'cancelled';
  note?: string;
  decisionNote?: string;
  reviewedBy?: string;
  createdAt: string;
}

function active(date: string) {
  return {
    archived: { $ne: true },
    activeFrom: { $lte: date },
    $or: [{ activeTo: { $exists: false } }, { activeTo: { $gte: date } }],
  };
}

export function previousDate(date: string) {
  return new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
}

/** Maximum simultaneous occupancy during the proposed assignment period. */
export function peakOccupancy(
  assignments: Pick<Assignment, 'activeFrom' | 'activeTo'>[],
  from: string,
  to?: string,
) {
  const changes = new Map<number, number>();
  const start = Date.parse(from);
  const end = to ? Date.parse(to) : Infinity;
  const day = 86_400_000;
  function add(at: number, delta: number) {
    if (Number.isFinite(at)) changes.set(at, (changes.get(at) ?? 0) + delta);
  }
  for (const assignment of assignments) {
    const first = Math.max(start, Date.parse(assignment.activeFrom));
    const last = Math.min(end, assignment.activeTo ? Date.parse(assignment.activeTo) : Infinity);
    if (first > last) continue;
    add(first, 1);
    add(last + day, -1);
  }
  let occupied = 0;
  let peak = 0;
  for (const [, delta] of [...changes].sort(([a], [b]) => a - b)) {
    occupied += delta;
    peak = Math.max(peak, occupied);
  }
  return peak;
}

export function createAssignments(
  storage: Storage,
  people: Users,
  audit: Audit,
  transport?: TransportQueries,
  accessEvents?: AccessEvents,
) {
  const assignments = storage.collection<Assignment>('assignments', [
    { key: { institutionId: 1, studentId: 1, direction: 1, activeFrom: 1, activeTo: 1 } },
    { key: { institutionId: 1, serviceId: 1, direction: 1, activeFrom: 1, activeTo: 1 } },
  ]);
  const requests = storage.collection<Change>('changeRequests', [
    { key: { institutionId: 1, studentId: 1, _id: -1 } },
    { key: { institutionId: 1, serviceId: 1, _id: -1 } },
    {
      key: { institutionId: 1, studentId: 1, direction: 1 },
      unique: true,
      partialFilterExpression: { state: 'submitted' },
    },
  ]);
  const guards = storage.collection<TenantRow & { version: number }>('assignmentGuards');
  let reconcile = async (_assignment: Assignment, _session: Transaction) => {
    void _assignment;
    void _session;
  };

  async function current(
    institutionId: string,
    studentId: string,
    date: string,
    direction?: TravelDirection,
    session?: Transaction,
  ) {
    return (await assignments())
      .find(
        {
          institutionId,
          studentId,
          ...(direction && { direction }),
          ...active(date),
        },
        { session },
      )
      .toArray();
  }

  async function roster(
    institutionId: string,
    serviceId: string,
    date: string,
    direction?: TravelDirection,
    session?: Transaction,
  ) {
    return (await assignments())
      .find(
        {
          institutionId,
          serviceId,
          ...(direction && { direction }),
          ...active(date),
        },
        { session },
      )
      .toArray();
  }

  async function accessibleServices(principal: Principal, date = localDate()) {
    if (principal.roles.includes('admin')) return null;
    const institutionId = institutionOf(principal);
    const [student, driver] = await Promise.all([
      principal.roles.includes('student') ? current(institutionId, principal.userId, date) : [],
      principal.roles.includes('driver')
        ? transport?.driverServices?.(institutionId, principal.userId, date)
        : [],
    ]);
    return new Set([
      ...student.map((row) => row.serviceId),
      ...(driver ?? []),
      ...(principal.roles.includes('staff') ? principal.scope.serviceIds : []),
    ]);
  }

  async function access(principal: Principal, serviceId: string, date = localDate()) {
    const scope = await accessibleServices(principal, date);
    return scope === null || scope.has(serviceId);
  }

  async function checkDestination(
    institutionId: string,
    destination: z.output<typeof destinationSchema>,
  ) {
    if (!transport) throw unavailable('Transport services have not been connected.');
    const service = (await transport.services(institutionId)).find(
      ({ id }) => id === destination.serviceId,
    );
    if (!service?.stops[destination.direction]?.some(({ id }) => id === destination.stopId)) {
      throw conflict('Choose a valid stop for this service and direction.');
    }
    return transport;
  }

  async function lock(institutionId: string, key: string, session: Transaction) {
    await (
      await guards()
    ).updateOne(
      { _id: `${institutionId}:${key}` },
      {
        $setOnInsert: { institutionId },
        $inc: { version: 1 },
      },
      { session, upsert: true },
    );
  }

  async function save(
    principal: Principal,
    input: z.output<typeof assignmentInput>,
    request: string,
    session: Transaction,
    replaceId?: string,
  ) {
    const { reason, acknowledgeCapacity, ...fields } = input;
    const { studentId, serviceId, direction, activeFrom, activeTo } = fields;
    const institutionId = institutionOf(principal);
    assertManage(principal, 'assignments.manage', serviceId);
    if (activeFrom < localDate() || (activeTo && activeTo < activeFrom)) {
      throw conflict(
        'Choose a current or future effective period with the end on or after the start.',
      );
    }
    const transportQueries = await checkDestination(institutionId, fields);
    const user = await people.find(institutionId, studentId, session);
    if (!user?.roles.includes('student') || user.status === 'disabled') throw missing();
    await lock(institutionId, `student:${studentId}:${direction}`, session);
    const records = await assignments();
    const previous = replaceId
      ? await records.findOne(
          {
            _id: replaceId,
            institutionId,
            studentId,
            direction,
            ...active(activeFrom),
          },
          { session },
        )
      : undefined;
    if (replaceId && !previous)
      throw conflict('The assignment being replaced is no longer effective.');
    if (previous) assertManage(principal, 'assignments.manage', previous.serviceId);
    for (const id of [...new Set([serviceId, ...(previous ? [previous.serviceId] : [])])].sort()) {
      await lock(institutionId, `service:${id}:${direction}`, session);
    }
    const interval = {
      archived: { $ne: true },
      ...(activeTo && { activeFrom: { $lte: activeTo } }),
      $or: [{ activeTo: { $exists: false } }, { activeTo: { $gte: activeFrom } }],
    };
    const overlap = await records.findOne(
      {
        institutionId,
        studentId,
        direction,
        ...interval,
        ...(previous && { _id: { $ne: previous._id } }),
      },
      { session },
    );
    if (overlap)
      throw conflict('This student already has an overlapping assignment for that direction.');
    const occupants = await records
      .find(
        {
          institutionId,
          serviceId,
          direction,
          ...interval,
          ...(previous && { _id: { $ne: previous._id } }),
        },
        { session, projection: { activeFrom: 1, activeTo: 1 } },
      )
      .toArray();
    await transportQueries.validateAssignment({
      institutionId,
      ...fields,
      occupied: peakOccupancy(occupants, activeFrom, activeTo),
      acknowledgeCapacity,
      session,
    });
    if (previous) {
      await records.updateOne(
        { _id: previous._id, institutionId },
        {
          $set:
            previous.activeFrom === activeFrom
              ? { archived: true }
              : { activeTo: previousDate(activeFrom) },
        },
        { session },
      );
    }
    const saved = { _id: newId(), institutionId, ...fields };
    await records.insertOne(saved, { session });
    if (previous) await reconcile({ ...previous, activeFrom }, session);
    await reconcile(saved, session);
    await audit.append(
      principal,
      previous ? 'assignment.reassigned' : 'assignment.created',
      saved._id,
      ['service', 'stop', 'direction', 'period'],
      request,
      session,
      reason,
    );
    const accessEvent = await accessEvents?.stage(
      {
        institutionId,
        userId: studentId,
        serviceId,
        reason: 'assignment',
      },
      session,
    );
    return { row: saved, accessEvent };
  }

  const router = Router();

  router.get('/assignment-options', async (_request, response) => {
    const principal = actor(response);
    const services = transport ? await transport.services(institutionOf(principal)) : [];
    const available =
      principal.roles.includes('admin') || principal.roles.includes('student')
        ? services
        : services.filter(({ id }) => principal.scope.serviceIds.includes(id));
    sendData(response, { connected: transport !== undefined, services: available });
  });

  router.get('/me/transport', async (_request, response) => {
    const principal = actor(response);
    const institutionId = institutionOf(principal);
    const today = localDate();
    const rows = await current(institutionId, principal.userId, today);
    const assignedServiceIds =
      principal.roles.includes('student') && transport?.upcoming
        ? await (
            await assignments()
          ).distinct('serviceId', {
            institutionId,
            studentId: principal.userId,
            $or: [{ activeTo: { $exists: false } }, { activeTo: { $gte: today } }],
          })
        : [];
    const queryScope = {
      ...principal,
      scope: {
        ...principal.scope,
        serviceIds: [...new Set([...principal.scope.serviceIds, ...assignedServiceIds])],
      },
    };
    const candidates = ((await transport?.upcoming?.(queryScope)) ?? []).filter(
      (trip) => trip.institutionId === institutionId && trip.serviceDate >= today,
    );
    const services =
      transport && (rows.length || candidates.length)
        ? await transport.services(institutionId)
        : [];
    const days = new Map([[today, Promise.resolve(rows)]]);
    const journeys = await Promise.all(
      candidates.map(async (trip) => {
        if (!days.has(trip.serviceDate))
          days.set(trip.serviceDate, current(institutionId, principal.userId, trip.serviceDate));
        const match = (await days.get(trip.serviceDate))?.find(
          (row) => row.serviceId === trip.serviceId && row.direction === trip.direction,
        );
        if (!match) return null;
        const service = services.find(({ id }) => id === trip.serviceId);
        const pickupStopId = trip.stopIds.includes(match.stopId) ? match.stopId : undefined;
        const stop = service?.stops[trip.direction]?.find(({ id }) => id === pickupStopId);
        const details = journeyPresentationSchema.safeParse(trip.presentation);
        return {
          id: trip.id,
          institutionId,
          serviceId: trip.serviceId,
          serviceDate: trip.serviceDate,
          direction: trip.direction,
          status: trip.status,
          plannedStartAt: trip.plannedStartAt,
          stopIds: trip.stopIds,
          pickupStopId,
          canTrack: rows.some(
            (row) => row.serviceId === trip.serviceId && row.direction === trip.direction,
          ),
          presentation: {
            ...details.data,
            serviceName: details.data?.serviceName ?? service?.name,
            stopName: pickupStopId ? details.data?.stopName ?? stop?.name : undefined,
          },
        };
      }),
    );
    sendData(response, {
      assignments: rows.map((row) => {
        const service = services.find(({ id }) => id === row.serviceId);
        return {
          ...publicRow(row),
          serviceName: service?.name,
          stopName: service?.stops[row.direction]?.find(({ id }) => id === row.stopId)?.name,
        };
      }),
      journeys: journeys.filter((trip) => trip !== null).slice(0, 30),
      connected: transport !== undefined,
    });
  });

  router.get('/assignments', async (request, response) => {
    const principal = actor(response);
    assertManage(principal, 'assignments.manage');
    const { cursor, limit } = pageQuery(request);
    const studentId =
      request.query.studentId === undefined ? undefined : requestId(request.query.studentId);
    const rows = await (
      await assignments()
    )
      .find({
        institutionId: institutionOf(principal),
        ...scopeFilter(principal),
        ...(studentId && { studentId }),
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    const labels = await (
      await people.users()
    )
      .find(
        {
          institutionId: institutionOf(principal),
          _id: { $in: rows.map(({ studentId }) => studentId) },
        },
        { projection: { name: 1 } },
      )
      .toArray();
    const names = new Map(labels.map((user) => [user._id, user.name]));
    sendPage(response, rows, limit, (row) => ({
      ...publicRow(row),
      studentName: names.get(row.studentId),
    }));
  });

  router.get('/assignment-roster', async (request, response) => {
    const principal = actor(response);
    assertManage(principal, 'assignments.manage');
    const { cursor, limit } = pageQuery(request);
    const institutionId = institutionOf(principal);
    const allowed = principal.roles.includes('admin')
      ? undefined
      : await (
          await assignments()
        ).distinct('studentId', {
          institutionId,
          ...scopeFilter(principal),
          ...active(localDate()),
        });
    const search =
      typeof request.query.search === 'string' ? request.query.search.trim().slice(0, 80) : '';
    const pattern = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const students = await (
      await people.users()
    )
      .find(
        {
          institutionId,
          roles: 'student',
          status: { $ne: 'disabled' },
          $and: [
            ...(allowed ? [{ _id: { $in: allowed } }] : []),
            ...(cursor ? [{ _id: { $lt: cursor } }] : []),
          ],
          ...(pattern && {
            $or: ['name', 'studentNumber', 'email'].map((key) => ({
              [key]: { $regex: pattern, $options: 'i' },
            })),
          }),
        },
        { projection: { name: 1, studentNumber: 1 } },
      )
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    sendPage(response, students, limit, ({ _id, name, studentNumber }) => ({
      id: _id,
      name,
      studentNumber,
    }));
  });

  router.post('/assignments', async (request, response) => {
    const input = validate(assignmentInput, request.body);
    const principal = actor(response);
    const result = await storage.transaction((session) =>
      save(principal, input, response.locals.requestId, session),
    );
    await accessEvents?.committed(result.accessEvent);
    sendData(response.status(201), publicRow(result.row));
  });

  router.post('/assignments/:id/reassign', async (request, response) => {
    const principal = actor(response);
    assertManage(principal, 'assignments.manage');
    const changes = validate(inputSchema, request.body);
    const id = requestId(request.params.id);
    const previous = await (
      await assignments()
    ).findOne({ _id: id, institutionId: institutionOf(principal), ...scopeFilter(principal) });
    if (!previous) throw missing();
    const result = await storage.transaction((session) =>
      save(
        principal,
        { ...changes, studentId: previous.studentId },
        response.locals.requestId,
        session,
        id,
      ),
    );
    await accessEvents?.committed(result.accessEvent);
    sendData(response.status(201), publicRow(result.row));
  });

  router.post('/assignments/:id/archive', async (request, response) => {
    const principal = actor(response);
    assertManage(principal, 'assignments.manage');
    const id = requestId(request.params.id);
    const { reason } = validate(
      z.strictObject({ reason: z.string().trim().min(3).max(240) }),
      request.body,
    );
    const institutionId = institutionOf(principal);
    const today = localDate();
    const result = await storage.transaction(async (session) => {
      const records = await assignments();
      const existing = await records.findOne(
        { _id: id, institutionId, ...scopeFilter(principal) },
        { session },
      );
      if (!existing) throw missing();
      if (
        existing.archivedAt ||
        existing.archived ||
        (existing.activeTo && existing.activeTo < today)
      )
        return { row: existing, accessEvent: undefined };
      await lock(institutionId, `student:${existing.studentId}:${existing.direction}`, session);
      await lock(institutionId, `service:${existing.serviceId}:${existing.direction}`, session);
      const archivedAt = new Date().toISOString();
      const changes = {
        archivedAt,
        ...(existing.activeFrom >= today ? { archived: true } : { activeTo: previousDate(today) }),
      };
      await records.updateOne({ _id: id, institutionId }, { $set: changes }, { session });
      await reconcile({ ...existing, activeFrom: today }, session);
      await audit.append(
        principal,
        'assignment.archived',
        id,
        ['active period'],
        response.locals.requestId,
        session,
        reason,
      );
      const accessEvent = await accessEvents?.stage(
        {
          institutionId,
          userId: existing.studentId,
          serviceId: existing.serviceId,
          reason: 'assignment',
        },
        session,
      );
      return { row: { ...existing, ...changes }, accessEvent };
    });
    await accessEvents?.committed(result.accessEvent);
    sendData(response, publicRow(result.row));
  });

  router.get(['/me/change-requests', '/change-requests'], async (request, response) => {
    const principal = actor(response);
    const personal = request.path.startsWith('/me/');
    if (!personal) assertManage(principal, 'assignments.manage');
    const { cursor, limit } = pageQuery(request);
    const rows = await (
      await requests()
    )
      .find({
        institutionId: institutionOf(principal),
        ...(personal ? { studentId: principal.userId } : scopeFilter(principal)),
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    sendPage(response, rows, limit, publicRow);
  });

  router.post('/me/change-requests', async (request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('student')) throw forbidden();
    if (!(await people.settings(institutionOf(principal))).changeRequestsEnabled) {
      throw conflict('The institution is not accepting new change requests.');
    }
    const input = validate(requestInput, request.body);
    if (input.effectiveDate < localDate())
      throw conflict('Choose a current or future effective date.');
    const institutionId = institutionOf(principal);
    await checkDestination(institutionId, input);
    const row: Change = {
      _id: newId(),
      institutionId,
      studentId: principal.userId,
      ...input,
      state: 'submitted',
      createdAt: new Date().toISOString(),
    };
    await (await requests()).insertOne(row).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        throw conflict('You already have a pending request for this direction.');
      }
      throw error;
    });
    sendData(response.status(201), publicRow(row));
  });

  router.post('/me/change-requests/:id/cancel', async (request, response) => {
    const principal = actor(response);
    const changed = await (
      await requests()
    ).findOneAndUpdate(
      {
        _id: requestId(request.params.id),
        institutionId: institutionOf(principal),
        studentId: principal.userId,
        state: 'submitted',
      },
      { $set: { state: 'cancelled' } },
      { returnDocument: 'after' },
    );
    if (!changed) throw missing();
    sendData(response, publicRow(changed));
  });

  router.post('/change-requests/:id/decision', async (request, response) => {
    const principal = actor(response);
    assertManage(principal, 'assignments.manage');
    const id = requestId(request.params.id);
    const input = validate(decisionSchema, request.body);
    const institutionId = institutionOf(principal);
    const result = await storage.transaction(async (session) => {
      const records = await requests();
      const row = await records.findOne(
        { _id: id, institutionId, ...scopeFilter(principal) },
        { session },
      );
      if (!row) throw missing();
      if (row.state !== 'submitted') throw conflict('This request has already been decided.');
      const prior = (
        await current(institutionId, row.studentId, row.effectiveDate, row.direction, session)
      )[0];
      if (prior && !canManage(principal, 'assignments.manage', prior.serviceId)) throw forbidden();
      const assignment =
        input.decision === 'approved'
          ? await save(
              principal,
              {
                studentId: row.studentId,
                serviceId: row.serviceId,
                stopId: row.stopId,
                direction: row.direction,
                activeFrom: row.effectiveDate,
                reason: input.note,
                acknowledgeCapacity: input.acknowledgeCapacity,
              },
              response.locals.requestId,
              session,
              prior?._id,
            )
          : undefined;
      const decision = {
        state: input.decision,
        decisionNote: input.note,
        reviewedBy: principal.userId,
      };
      await records.updateOne({ _id: id, institutionId }, { $set: decision }, { session });
      await audit.append(
        principal,
        `assignment.request.${input.decision}`,
        id,
        ['state'],
        response.locals.requestId,
        session,
        input.note,
      );
      return { row: { ...row, ...decision }, accessEvent: assignment?.accessEvent };
    });
    await accessEvents?.committed(result.accessEvent);
    sendData(response, publicRow(result.row));
  });

  return {
    current,
    roster,
    access,
    accessibleServices,
    router,
    lock,
    initialize: [assignments, requests, guards],
    setReconciler(handler: typeof reconcile) {
      reconcile = handler;
    },
  };
}

export type Assignments = ReturnType<typeof createAssignments>;
