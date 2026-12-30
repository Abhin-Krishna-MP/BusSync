import { Router } from 'express';
import { z } from 'zod';
import {
  announcementSeveritySchema,
  directionSchema,
  entityIdSchema,
  operationalNoticeDataSchema,
  serviceDateSchema,
  type EventEnvelope,
  type Principal,
} from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { Assignments } from '../assignments/index.js';
import type { TransportQueries, TripSnapshot } from '../assignments/transport.js';
import type { Audit } from '../audit/index.js';
import { digest } from '../auth/secrets.js';
import type { Emit } from '../communities/index.js';
import type { Notifications } from '../notifications/index.js';
import type { Users } from '../users/index.js';
import {
  actor,
  assertManage,
  canManage,
  conflict,
  duplicate,
  forbidden,
  institutionOf,
  localDate,
  missing,
  newId,
  pageQuery,
  requestId,
  sendPage,
  unavailable,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';

const inputSchema = z.strictObject({
  title: z.string().trim().min(3).max(100),
  body: z.string().trim().min(3).max(2400),
  severity: announcementSeveritySchema,
  expiresAt: z.iso.datetime(),
  audience: z.enum(['services', 'trips', 'fleet']),
  serviceIds: z.array(entityIdSchema).max(50),
  tripIds: z.array(entityIdSchema).max(25),
});
type Input = z.infer<typeof inputSchema>;
interface Announcement extends TenantRow, Input {
  authorId?: string;
  sourceEventId?: string;
  pinned: boolean;
  status: 'draft' | 'published' | 'retracted';
  delivery: 'draft' | 'inbox' | 'retracted';
  effectiveAt: string;
  version: number;
}
const capability = 'announcements.manage';
const transportEventData = z.object({
  status: z.string().optional(),
  kind: z.string().optional(),
  delayMinutes: z.number().int().positive().max(720).optional(),
});

function transportNoticeId(institutionId: string, eventId: string) {
  return digest(`transport-notice:${institutionId}:${eventId}`).slice(0, 24);
}

function operationalNotice(envelope: EventEnvelope) {
  if (envelope.type === 'trip.operational_notice.requested')
    return operationalNoticeDataSchema.safeParse(envelope.data).data;
  const details = transportEventData.safeParse(envelope.data).data;
  if (!details) return undefined;
  const { kind, status, delayMinutes } = details;
  if (envelope.type === 'trip.status.changed' && status === 'cancelled')
    return { category: 'cancellation', state: 'active' } as const;
  if (envelope.type === 'trip.route.changed')
    return { category: 'route_change', state: 'active' } as const;
  if (envelope.type === 'trip.vehicle.changed')
    return { category: 'vehicle_change', state: 'active' } as const;
  if (kind !== 'delay' && kind !== 'breakdown') return undefined;
  if (envelope.type === 'trip.disruption.created')
    return { category: kind, state: 'active', delayMinutes } as const;
  if (envelope.type === 'trip.disruption.updated' && status === 'resolved')
    return { category: kind, state: 'resolved', delayMinutes } as const;
  return undefined;
}

function dto(row: Announcement) {
  const {
    _id,
    title,
    body,
    severity,
    expiresAt,
    audience,
    serviceIds,
    tripIds,
    pinned,
    status,
    delivery,
    effectiveAt,
  } = row;
  return {
    id: _id,
    title,
    body,
    severity,
    expiresAt,
    audience,
    serviceIds,
    tripIds,
    pinned,
    status,
    delivery,
    effectiveAt,
  };
}

export function createAnnouncements(
  storage: Storage,
  people: Users,
  assignments: Assignments,
  audit: Audit,
  notifications: Notifications,
  emit: Emit,
  transport?: TransportQueries,
  communityServiceFor?: (principal: Principal, id: string) => Promise<string>,
) {
  const collection = storage.collection<Announcement>('announcements', [
    { key: { institutionId: 1, _id: -1 } },
    { key: { institutionId: 1, serviceIds: 1, status: 1, expiresAt: 1 } },
  ]);

  async function targets(principal: Principal, input: Input) {
    assertManage(principal, capability);
    if (!transport) throw unavailable('Transport audiences have not been connected.');
    const institutionId = institutionOf(principal);
    if (
      Date.parse(input.expiresAt) <= Date.now() ||
      Date.parse(input.expiresAt) > Date.now() + 90 * 86_400_000
    ) {
      throw conflict('Choose an expiry within the next 90 days.');
    }
    const services = await transport.services(institutionId);
    const allowed = new Set(services.map(({ id }) => id));
    let serviceIds = [...new Set(input.serviceIds)];
    const tripIds = [...new Set(input.tripIds)];
    const trips: TripSnapshot[] = [];
    if (input.audience === 'fleet') {
      if (!principal.roles.includes('admin')) throw forbidden();
      if (serviceIds.length || tripIds.length)
        throw conflict('Fleet notices use the full institution fleet.');
      serviceIds = [...allowed];
    } else if (input.audience === 'trips') {
      if (!tripIds.length || serviceIds.length)
        throw conflict('Select the journeys affected by this notice.');
      for (const id of tripIds) {
        const trip = await transport.trip(institutionId, id);
        if (!trip || trip.institutionId !== institutionId) throw missing();
        trips.push(trip);
      }
      serviceIds = [...new Set(trips.map(({ serviceId }) => serviceId))];
    } else if (!serviceIds.length || tripIds.length) throw conflict('Select at least one service.');
    if (!serviceIds.length) throw conflict('No services match this audience.');
    for (const serviceId of serviceIds) {
      if (!allowed.has(serviceId)) throw missing();
      assertManage(principal, capability, serviceId);
    }
    return { serviceIds, tripIds, trips };
  }

  async function recipients(
    institutionId: string,
    selection: Awaited<ReturnType<typeof targets>>,
    date: string,
    session?: Transaction,
  ) {
    const studentIds = new Set<string>();
    const drivers = new Set(
      selection.trips.flatMap((trip) => (trip.driverId ? [trip.driverId] : [])),
    );
    if (selection.trips.length) {
      for (const trip of selection.trips) {
        for (const row of await assignments.roster(
          institutionId,
          trip.serviceId,
          trip.serviceDate,
          trip.direction,
          session,
        )) {
          studentIds.add(row.studentId);
        }
      }
    } else {
      for (const serviceId of selection.serviceIds) {
        for (const row of await assignments.roster(
          institutionId,
          serviceId,
          date,
          undefined,
          session,
        ))
          studentIds.add(row.studentId);
      }
    }
    const users = await (
      await people.users()
    )
      .find(
        {
          institutionId,
          status: 'active',
          $or: [
            { _id: { $in: [...studentIds] }, roles: 'student' },
            { _id: { $in: [...drivers] }, roles: 'driver' },
            { roles: 'staff', serviceIds: { $in: selection.serviceIds } },
            { roles: 'admin' },
            ...(!selection.trips.length && transport?.driverServices
              ? [{ roles: 'driver' as const }]
              : []),
          ],
        },
        { session, projection: { _id: 1, roles: 1 } },
      )
      .toArray();
    if (!selection.trips.length && transport?.driverServices) {
      const eligible = [];
      for (const user of users) {
        if (
          user.roles.some((role) => role !== 'driver') ||
          (await transport.driverServices(institutionId, user._id, date)).some((id) =>
            selection.serviceIds.includes(id),
          )
        )
          eligible.push(user);
      }
      return eligible;
    }
    return users;
  }

  function href(roles: Principal['roles'], id: string) {
    const role = roles.includes('student')
      ? 'student'
      : roles.includes('staff')
      ? 'staff'
      : roles.includes('admin')
      ? 'admin'
      : 'driver';
    return role === 'driver' ? `/announcements/${id}` : `/${role}/announcements?notice=${id}`;
  }

  async function persistInbox(
    row: Announcement,
    selection: Awaited<ReturnType<typeof targets>>,
    now: Date,
    session: Transaction,
  ) {
    const audience = await recipients(row.institutionId, selection, localDate(now), session);
    await notifications.enqueueMany(
      audience.map((user) => ({
        institutionId: row.institutionId,
        recipientId: user._id,
        eventId: row._id,
        type: 'announcement',
        title: row.title,
        message: 'A transport announcement is available.',
        severity: row.severity,
        expiresAt: new Date(row.expiresAt),
        href: href(user.roles, row._id),
      })),
      session,
    );
  }

  async function event(row: Announcement, state: 'published' | 'retracted' | 'updated') {
    for (const serviceId of row.serviceIds) {
      await emit({
        eventId: `${row._id}:${row.version}:${serviceId}`,
        type: `announcement.${state}`,
        version: row.version,
        occurredAt: new Date().toISOString(),
        scope: { institutionId: row.institutionId, serviceId },
        data: { announcementId: row._id },
      });
    }
  }

  function canEdit(principal: Principal, row: Announcement) {
    return row.serviceIds.every((id) => canManage(principal, capability, id));
  }

  async function publish(
    principal: Principal,
    input: Input,
    id: string | undefined,
    request: string,
    transportEventId?: string,
  ) {
    const institutionId = institutionOf(principal);
    const sourceId = transportEventId && transportNoticeId(institutionId, transportEventId);
    if (sourceId && transportEventId) {
      const prior = await (
        await collection()
      ).findOne({
        institutionId,
        _id: { $in: [sourceId, transportEventId] },
      });
      if (prior) return prior;
    }
    const selection = await targets(principal, input);
    const saved = await storage.transaction(async (session) => {
      const records = await collection();
      const key = id ?? sourceId;
      const existing = key ? await records.findOne({ _id: key, institutionId }, { session }) : null;
      if (existing && transportEventId) return existing;
      if (id && !existing) throw missing();
      if (existing && !canEdit(principal, existing)) throw forbidden();
      if (existing?.status === 'published') return existing;
      if (existing?.status === 'retracted') throw conflict('This notice was retracted.');
      const now = new Date();
      const { serviceIds, tripIds } = selection;
      const row: Announcement = {
        _id: existing?._id ?? sourceId ?? newId(),
        institutionId,
        ...(transportEventId && { sourceEventId: transportEventId }),
        ...input,
        serviceIds,
        tripIds,
        authorId: existing?.authorId ?? principal.userId,
        pinned: false,
        status: 'published',
        delivery: 'inbox',
        effectiveAt: now.toISOString(),
        version: (existing?.version ?? 0) + 1,
      };
      if (existing)
        await records.replaceOne({ _id: row._id, institutionId, version: existing.version }, row, {
          session,
        });
      else await records.insertOne(row, { session });
      await persistInbox(row, selection, now, session);
      await audit.append(
        principal,
        'announcement.published',
        row._id,
        ['audience', 'severity', 'expiry'],
        request,
        session,
      );
      return row;
    });
    if (saved.status === 'published') await event(saved, 'published');
    return saved;
  }

  async function consumeOperationalNotice(envelope: EventEnvelope, now = new Date()) {
    if (!transport || !envelope.scope.tripId) return;
    const data = operationalNotice(envelope);
    const occurredAt = Date.parse(envelope.occurredAt);
    const expiresAt = new Date(occurredAt + 24 * 3_600_000);
    if (
      !data ||
      !Number.isFinite(occurredAt) ||
      occurredAt > now.getTime() + 120_000 ||
      expiresAt <= now
    )
      return;
    const { institutionId, tripId, serviceId } = envelope.scope;
    const trip = await transport.trip(institutionId, tripId);
    if (
      !trip ||
      trip.institutionId !== institutionId ||
      (serviceId && trip.serviceId !== serviceId)
    )
      return;
    const { category, state } = data;
    const delayMinutes = 'delayMinutes' in data ? data.delayMinutes : undefined;
    if (
      (category === 'cancellation' && (trip.status !== 'cancelled' || state !== 'active')) ||
      (category !== 'cancellation' && trip.status === 'cancelled')
    )
      return;

    const copy = {
      cancellation: [
        'Journey cancelled',
        'This bus journey has been cancelled. Check with transport support if you need assistance.',
      ],
      delay:
        state === 'resolved'
          ? [
              'Bus delay resolved',
              'Transport staff have marked the delay as resolved. Check the journey for the latest schedule.',
            ]
          : [
              'Bus journey delayed',
              delayMinutes === undefined
                ? 'A delay was reported. Check the journey for updates.'
                : `An estimated ${delayMinutes}-minute delay was reported. Check the journey for updates.`,
            ],
      breakdown:
        state === 'resolved'
          ? [
              'Bus disruption resolved',
              'Transport staff have resolved the vehicle disruption. Check the journey for updates.',
            ]
          : [
              'Bus journey interrupted',
              'A vehicle disruption was reported. Check the journey for instructions.',
            ],
      route_change: [
        'Journey route updated',
        'Check your journey for the updated route and pickup information.',
      ],
      vehicle_change: [
        'Journey vehicle changed',
        'Check your journey for the updated bus details.',
      ],
    };
    const [title, body] = copy[category];
    if (!title || !body) return;
    const row: Announcement = {
      _id: transportNoticeId(institutionId, envelope.eventId),
      institutionId,
      sourceEventId: envelope.eventId,
      title,
      body,
      serviceIds: [trip.serviceId],
      tripIds: [trip.id],
      audience: 'trips',
      severity:
        category === 'cancellation' ? 'critical' : state === 'resolved' ? 'info' : 'warning',
      effectiveAt: new Date(occurredAt).toISOString(),
      expiresAt: expiresAt.toISOString(),
      status: 'published',
      delivery: 'inbox',
      version: 1,
      pinned: category === 'cancellation',
    };
    const saved = await storage
      .transaction(async (session) => {
        const records = await collection();
        const prior = await records.findOne(
          { _id: { $in: [row._id, envelope.eventId] }, institutionId },
          { session },
        );
        if (prior) return null;
        await records.insertOne(row, { session });
        await persistInbox(
          row,
          { serviceIds: row.serviceIds, tripIds: row.tripIds, trips: [trip] },
          now,
          session,
        );
        return row;
      })
      .catch(async (error: unknown) => {
        if (
          duplicate(error) &&
          (await (
            await collection()
          ).findOne({
            _id: row._id,
            institutionId,
            sourceEventId: envelope.eventId,
          }))
        )
          return null;
        throw error;
      });
    if (saved) await event(saved, 'published');
  }

  async function canRead(principal: Principal, row: Announcement) {
    if (row.status !== 'published' || row.expiresAt <= new Date().toISOString()) return false;
    if (principal.roles.includes('admin')) return true;
    if (
      principal.roles.includes('staff') &&
      row.serviceIds.some((id) => principal.scope.serviceIds.includes(id))
    )
      return true;
    if (row.audience === 'trips' && transport) {
      for (const id of row.tripIds) {
        const trip = await transport.trip(row.institutionId, id);
        if (trip?.institutionId !== row.institutionId) continue;
        if (principal.roles.includes('driver') && trip.driverId === principal.userId) return true;
        if (
          principal.roles.includes('student') &&
          (
            await assignments.current(
              row.institutionId,
              principal.userId,
              trip.serviceDate,
              trip.direction,
            )
          ).some(({ serviceId }) => serviceId === trip.serviceId) &&
          (await assignments.access(principal, trip.serviceId))
        )
          return true;
      }
      return false;
    }
    for (const serviceId of row.serviceIds)
      if (await assignments.access(principal, serviceId)) return true;
    return false;
  }

  const router = Router();
  router.get('/announcements', async (request, response) => {
    const principal = actor(response);
    const institutionId = institutionOf(principal);
    const { cursor, limit } = pageQuery(request);
    const manage = request.query.manage === 'true';
    if (manage) assertManage(principal, capability);
    const baseFilter = {
      institutionId,
      ...(!manage && {
        status: 'published' as const,
        expiresAt: { $gt: new Date().toISOString() },
      }),
      ...(principal.roles.includes('staff') &&
        !principal.roles.includes('admin') &&
        !principal.roles.includes('student') &&
        !principal.roles.includes('driver') && { serviceIds: { $in: principal.scope.serviceIds } }),
    };
    const scan = (await collection())
      .find({
        ...baseFilter,
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .batchSize(50);
    const visible = [];
    try {
      for await (const row of scan) {
        if (manage ? canEdit(principal, row) : await canRead(principal, row)) visible.push(row);
        if (visible.length > limit) break;
      }
    } finally {
      await scan.close();
    }
    sendPage(response, visible, limit, dto);
  });

  async function highlighted(principal: Principal, serviceId?: string) {
    const scan = (await collection())
      .find({
        institutionId: institutionOf(principal),
        status: 'published',
        expiresAt: { $gt: new Date().toISOString() },
        $or: [{ pinned: true }, { severity: { $in: ['warning', 'critical'] } }],
        ...(serviceId && { serviceIds: serviceId }),
      })
      .sort({ pinned: -1, _id: -1 })
      .batchSize(20);
    const rows = [];
    try {
      for await (const row of scan) {
        if (await canRead(principal, row)) rows.push(dto(row));
        if (rows.length === 10) break;
      }
    } finally {
      await scan.close();
    }
    return rows;
  }

  router.get('/announcements/pinned', async (_request, response) => {
    sendData(response, await highlighted(actor(response)));
  });

  router.get('/communities/:id/announcements', async (request, response) => {
    const principal = actor(response);
    if (!communityServiceFor) throw missing();
    const serviceId = await communityServiceFor(principal, requestId(request.params.id));
    sendData(response, await highlighted(principal, serviceId));
  });

  router.get('/announcements/trip-options', async (request, response) => {
    const principal = actor(response);
    const input = validate(
      z.strictObject({
        serviceId: entityIdSchema,
        date: serviceDateSchema,
        direction: directionSchema,
      }),
      request.query,
    );
    assertManage(principal, capability, input.serviceId);
    if (!transport) throw unavailable('Transport trips have not been connected.');
    const institutionId = institutionOf(principal);
    const trips = (
      await transport.trips(institutionId, input.serviceId, input.date, input.direction)
    ).filter(
      (trip) =>
        trip.institutionId === institutionId &&
        trip.serviceId === input.serviceId &&
        trip.serviceDate === input.date &&
        trip.direction === input.direction,
    );
    sendData(response, trips);
  });

  router.get('/announcements/:id', async (request, response) => {
    const principal = actor(response);
    const row = await (
      await collection()
    ).findOne({ _id: requestId(request.params.id), institutionId: institutionOf(principal) });
    if (!row || (!canEdit(principal, row) && !(await canRead(principal, row)))) throw missing();
    sendData(response, dto(row));
  });

  router.post('/announcements/preview', async (request, response) => {
    const principal = actor(response);
    const input = validate(inputSchema, request.body);
    const selection = await targets(principal, input);
    sendData(response, {
      services: selection.serviceIds.length,
      trips: selection.tripIds.length,
      recipients: (await recipients(institutionOf(principal), selection, localDate())).length,
    });
  });

  router.post('/announcements', async (request, response) => {
    const principal = actor(response);
    const { draft, ...input } = validate(
      inputSchema.extend({ draft: z.boolean().default(false) }),
      request.body,
    );
    if (!draft) {
      sendData(
        response.status(201),
        dto(await publish(principal, input, undefined, response.locals.requestId)),
      );
      return;
    }
    const { serviceIds, tripIds } = await targets(principal, input);
    const row: Announcement = {
      _id: newId(),
      institutionId: institutionOf(principal),
      ...input,
      serviceIds,
      tripIds,
      authorId: principal.userId,
      status: 'draft',
      delivery: 'draft',
      pinned: false,
      effectiveAt: new Date().toISOString(),
      version: 1,
    };
    await (await collection()).insertOne(row);
    sendData(response.status(201), dto(row));
  });

  router.patch('/announcements/:id', async (request, response) => {
    const principal = actor(response);
    const id = requestId(request.params.id);
    const institutionId = institutionOf(principal);
    const input = validate(inputSchema, request.body);
    const records = await collection();
    const row = await records.findOne({ _id: id, institutionId });
    if (!row) throw missing();
    if (!canEdit(principal, row)) throw forbidden();
    if (row.status !== 'draft') throw conflict('Only draft announcements can be edited.');
    const { serviceIds, tripIds } = await targets(principal, input);
    const updated = await records.findOneAndUpdate(
      { _id: id, institutionId, version: row.version },
      { $set: { ...input, serviceIds, tripIds }, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
    if (!updated) throw conflict('The draft changed. Refresh and try again.');
    sendData(response, dto(updated));
  });

  router.post('/announcements/:id/:action', async (request, response) => {
    const principal = actor(response);
    const id = requestId(request.params.id);
    const action = validate(z.enum(['publish', 'pin', 'retract']), request.params.action);
    const input = validate(z.strictObject({ pinned: z.boolean().optional() }), request.body);
    const institutionId = institutionOf(principal);
    const records = await collection();
    const row = await records.findOne({ _id: id, institutionId });
    if (!row) throw missing();
    if (!canEdit(principal, row)) throw forbidden();
    if (action === 'publish') {
      const { title, body, severity, audience, expiresAt } = row;
      const saved = await publish(
        principal,
        {
          title,
          body,
          severity,
          audience,
          expiresAt,
          serviceIds: audience === 'services' ? row.serviceIds : [],
          tripIds: audience === 'trips' ? row.tripIds : [],
        },
        row._id,
        response.locals.requestId,
      );
      sendData(response, dto(saved));
      return;
    }
    if (row.status !== 'published' || row.expiresAt <= new Date().toISOString())
      throw conflict('This announcement is no longer active.');
    const updated = await storage.transaction(async (session) => {
      const changes =
        action === 'retract'
          ? { status: 'retracted' as const, delivery: 'retracted' as const, pinned: false }
          : { pinned: input.pinned ?? true };
      const result = await records.findOneAndUpdate(
        { _id: id, institutionId, version: row.version },
        { $set: changes, $inc: { version: 1 } },
        { returnDocument: 'after', session },
      );
      if (!result) throw conflict('The announcement changed. Refresh and try again.');
      if (action === 'retract') await notifications.removeAnnouncement(institutionId, id, session);
      await audit.append(
        principal,
        `announcement.${action}`,
        id,
        Object.keys(changes),
        response.locals.requestId,
        session,
      );
      return result;
    });
    await event(updated, action === 'retract' ? 'retracted' : 'updated');
    sendData(response, dto(updated));
  });

  return {
    router,
    publish,
    consumeOperationalNotice,
    initialize: collection,
    async canView(principal: Principal, id: string) {
      const row = await (
        await collection()
      ).findOne({ _id: id, institutionId: institutionOf(principal) });
      return !!row && canRead(principal, row);
    },
  };
}
