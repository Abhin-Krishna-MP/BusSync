import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  calendarInput,
  disruptionInput,
  entityIdSchema,
  locationInput,
  reasonInput,
  routeInput,
  scheduleInput,
  serviceDateSchema,
  serviceInput,
  stopInput,
  tripStatusSchema,
  vehicleInput,
  type Principal,
} from '@busync/contracts';
import type { EventBus } from '../infrastructure/events/index.js';
import type { TransportMongo } from '../infrastructure/mongo/transport.js';
import { authenticate, type IdentityVerifier } from '../middleware/auth/index.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { createIncident, overrideRoute, updateIncident } from '../modules/disruptions/commands.js';
import { saveService, saveVehicle } from '../modules/fleet/commands.js';
import { createStop, draftRoute, publishRoute } from '../modules/routes/commands.js';
import { saveException, saveSchedule } from '../modules/schedules/commands.js';
import { ingest, snapshot } from '../modules/tracking/index.js';
import { activeRoute, generateTrip, recordStop, updateTrip } from '../modules/trips/commands.js';
import { HttpError, sendData } from '../utils/http.js';
import {
  commandContext,
  conflict,
  denied,
  isAdmin,
  isStaff,
  missing,
  unavailable,
  type Command,
} from './transport-context.js';
import { tripSnapshot } from './transport-queries.js';
import type { TransportPartners, Trip } from './transport-types.js';

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new HttpError(
      400,
      'INVALID_TRANSPORT_INPUT',
      parsed.error.issues
        .map((issue) => [issue.path.join('.'), issue.message].filter(Boolean).join(' — '))
        .join('. '),
    );
  return parsed.data;
}
const reason = z.strictObject({ reason: reasonInput });
const page = z.object({
  cursor: entityIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
const tripList = page.extend({
  date: serviceDateSchema.optional(),
  status: tripStatusSchema.optional(),
  serviceId: entityIdSchema.optional(),
});
const id = (req: Request, param = 'id') => parse(entityIdSchema, req.params[param]);
const publicRow = <T extends { _id: string }>(row: T) => {
  const { _id, ...data } = row;
  return { ...data, id: _id };
};
const actor = (res: Response) => res.locals.principal ?? denied();
export function tripDto(trip: Trip, principal: Principal) {
  return {
    ...tripSnapshot(trip),
    version: trip.version,
    route: activeRoute(trip),
    stops: trip.stops,
    ...(isStaff(principal) && {
      vehicleId: trip.vehicleId,
      originalRouteId: trip.route._id,
      overrides: trip.overrides.map(({ route, reason, occurredAt }) => ({
        id: route._id,
        reason,
        occurredAt,
      })),
    }),
    ...(principal.userId === trip.driverId &&
      principal.roles.includes('driver') &&
      trip.tracking && { trackingSessionId: trip.tracking.id }),
  };
}
const duplicate = (error: unknown) =>
  error && typeof error === 'object' && 'code' in error && error.code === 11000;

export function transportRouter(
  store: TransportMongo,
  verifier?: IdentityVerifier,
  partners?: TransportPartners,
  events?: EventBus,
) {
  const router = Router();
  const streams = new Map<string, number>();
  router.use(
    (req, _res, next) => {
      if (
        !/^\/(?:vehicles|services|stops|route-versions|schedules|calendar-exceptions|trips|disruptions|ops)(?:\/|$)/.test(
          req.path,
        )
      )
        return next('router');
      next();
    },
    rateLimit(500, 60_000, 'ip'),
    authenticate(verifier),
    rateLimit(150, 60_000, 'actor'),
  );

  function mutate(
    action: (ctx: Command, req: Request) => Promise<unknown>,
    status = 200,
    serialize = true,
  ) {
    return async (req: Request, res: Response) => {
      const principal = actor(res);
      const { connection, collection } = await store.open();
      const institutionId = principal.scope.institutionId;
      try {
        await collection('transportLocks').updateOne(
          { _id: institutionId },
          { $setOnInsert: { institutionId, revision: 0 } },
          { upsert: true },
        );
      } catch (error) {
        if (!duplicate(error)) throw error;
      }
      const execute = () =>
        connection.getClient().withSession((session) =>
          session.withTransaction(async () => {
            if (serialize)
              await collection('transportLocks').updateOne(
                { _id: institutionId },
                { $inc: { revision: 1 } },
                { session },
              );
            return action(
              commandContext(collection, principal, res.locals.requestId, session, partners),
              req,
            );
          }),
        );
      try {
        const result = await execute();
        sendData(res.status(status), result);
      } catch (error) {
        if (duplicate(error)) conflict('A record with those identifiers already exists.');
        throw error;
      }
    };
  }

  async function canView(principal: Principal, trip: Trip) {
    if (isAdmin(principal)) return true;
    if (principal.roles.includes('staff') && principal.scope.serviceIds.includes(trip.serviceId))
      return true;
    if (principal.roles.includes('driver') && principal.userId === trip.driverId) return true;
    return (
      principal.roles.includes('student') &&
      (await (partners ?? unavailable()).studentCanView(principal, trip))
    );
  }
  function findTrip(ctx: Command, req: Request) {
    return ctx
      .collection('trips')
      .findOne({ institutionId: ctx.institutionId, _id: id(req) }, ctx.options)
      .then((trip) => trip ?? missing());
  }

  const lists = [
    'vehicles',
    'services',
    'stops',
    'schedules',
    'calendarExceptions',
    'routeVersions',
  ] as const;
  for (const name of lists) {
    const path =
      { calendarExceptions: 'calendar-exceptions', routeVersions: 'route-versions' }[
        name as 'calendarExceptions' | 'routeVersions'
      ] ?? name;
    router.get('/' + path, async (req, res) => {
      const principal = actor(res);
      if (!isStaff(principal) || (['vehicles', 'stops'].includes(name) && !isAdmin(principal)))
        denied();
      const { cursor, limit } = parse(page, req.query);
      const { collection } = await store.open();
      const db = collection(name);
      const scoped = !isAdmin(principal) ? { serviceId: { $in: principal.scope.serviceIds } } : {};
      const serviceScope = name === 'services' && !isAdmin(principal);
      let filter: object = {
        institutionId: principal.scope.institutionId,
        ...(!serviceScope && scoped),
        ...(cursor && { _id: { $gt: cursor } }),
        ...(['services', 'vehicles'].includes(name) && { archived: { $ne: true } }),
      };
      if (serviceScope)
        filter = {
          ...filter,
          _id: { $in: principal.scope.serviceIds, ...(cursor && { $gt: cursor }) },
        };
      if (name === 'calendarExceptions' && !isAdmin(principal)) {
        const scheduleIds = await collection('schedules').distinct('_id', {
          institutionId: principal.scope.institutionId,
          ...scoped,
        });
        filter = {
          institutionId: principal.scope.institutionId,
          scheduleId: { $in: scheduleIds },
          ...(cursor && { _id: { $gt: cursor } }),
        };
      }
      const rows = await db
        .find(filter)
        .sort({ _id: 1 })
        .limit(limit + 1)
        .toArray();
      sendData(res, rows.slice(0, limit).map(publicRow), {
        nextCursor: rows.length > limit ? rows[limit - 1]!._id : null,
      });
    });
  }

  const setup = <T extends z.ZodType>(schema: T) =>
    z.strictObject({ record: schema, reason: reasonInput });
  router.post(
    '/vehicles',
    mutate(async (ctx, req) => {
      const body = parse(setup(vehicleInput), req.body);
      return publicRow(await saveVehicle(ctx, body.record, body.reason));
    }, 201),
  );
  router.patch(
    '/vehicles/:id',
    mutate(async (ctx, req) => {
      const body = parse(setup(vehicleInput), req.body);
      return publicRow(await saveVehicle(ctx, body.record, body.reason, id(req)));
    }),
  );
  router.post(
    '/vehicles/:id/archive',
    mutate(async (ctx, req) =>
      publicRow(
        await saveVehicle(ctx, { archived: true }, parse(reason, req.body).reason, id(req)),
      ),
    ),
  );
  router.post(
    '/services',
    mutate(async (ctx, req) => {
      const body = parse(setup(serviceInput), req.body);
      return publicRow(await saveService(ctx, body.record, body.reason));
    }, 201),
  );
  router.patch(
    '/services/:id',
    mutate(async (ctx, req) => {
      const body = parse(setup(serviceInput), req.body);
      return publicRow(await saveService(ctx, body.record, body.reason, id(req)));
    }),
  );
  router.post(
    '/services/:id/archive',
    mutate(async (ctx, req) =>
      publicRow(
        await saveService(ctx, { archived: true }, parse(reason, req.body).reason, id(req)),
      ),
    ),
  );
  router.post(
    '/stops',
    mutate(async (ctx, req) => {
      const body = parse(setup(stopInput), req.body);
      return publicRow(await createStop(ctx, body.record, body.reason));
    }, 201),
  );
  router.post(
    '/services/:id/route-versions',
    mutate(async (ctx, req) => {
      const body = parse(setup(routeInput), req.body);
      return publicRow(await draftRoute(ctx, id(req), body.record, body.reason));
    }, 201),
  );
  router.post(
    '/route-versions/:id/publish',
    mutate(async (ctx, req) =>
      publicRow(await publishRoute(ctx, id(req), parse(reason, req.body).reason)),
    ),
  );
  router.post(
    '/schedules',
    mutate(async (ctx, req) => {
      const body = parse(setup(scheduleInput), req.body);
      return publicRow(await saveSchedule(ctx, body.record, body.reason));
    }, 201),
  );
  router.patch(
    '/schedules/:id',
    mutate(async (ctx, req) => {
      const body = parse(setup(scheduleInput), req.body);
      return publicRow(await saveSchedule(ctx, body.record, body.reason, id(req)));
    }),
  );
  router.post(
    '/calendar-exceptions',
    mutate(
      async (ctx, req) => publicRow((await saveException(ctx, parse(calendarInput, req.body)))!),
      201,
    ),
  );

  router.get('/trips', async (req, res) => {
    const principal = actor(res);
    const { cursor, limit, status, date, serviceId } = parse(tripList, req.query);
    const { collection } = await store.open();
    const studentServices =
      principal.roles.includes('student') && !isAdmin(principal)
        ? await (partners ?? unavailable()).studentServiceIds(principal)
        : [];
    const visibleServices = [
      ...new Set([
        ...(principal.roles.includes('staff') ? principal.scope.serviceIds : []),
        ...studentServices,
      ]),
    ];
    const rows = await collection('trips')
      .find({
        institutionId: principal.scope.institutionId,
        ...(cursor && { _id: { $gt: cursor } }),
        ...(status && { status }),
        ...(date && { date }),
        ...(serviceId && { serviceId }),
        ...(!isAdmin(principal) && {
          $or: [
            { serviceId: { $in: visibleServices } },
            ...(principal.roles.includes('driver') ? [{ driverId: principal.userId }] : []),
          ],
        }),
      })
      .sort({ _id: 1 })
      .limit(limit + 1)
      .toArray();
    const visible = (
      await Promise.all(
        rows
          .slice(0, limit)
          .map(async (row) => ((await canView(principal, row)) ? tripDto(row, principal) : null)),
      )
    ).filter(Boolean);
    sendData(res, visible, { nextCursor: rows.length > limit ? rows[limit - 1]!._id : null });
  });
  router.post(
    '/trips/generate',
    mutate(async (ctx, req) => {
      const { scheduleId, date } = parse(
        z.strictObject({ scheduleId: entityIdSchema, date: serviceDateSchema }),
        req.body,
      );
      return tripDto(await generateTrip(ctx, scheduleId, date), ctx.actor);
    }, 201),
  );
  router.get('/trips/:id/events', async (req, res) => {
    const bus = events ?? unavailable();
    const identity = verifier ?? unavailable();
    const principal = actor(res);
    const token = /^Bearer ([^\s,]+)$/i.exec(req.get('Authorization') ?? '')?.[1];
    if (!token) return denied();
    const { collection } = await store.open();
    const key = { institutionId: principal.scope.institutionId, _id: id(req) };
    const initial = (await collection('trips').findOne(key)) ?? missing();
    if (!(await canView(principal, initial))) missing();
    const streamKey = key.institutionId + ':' + principal.userId;
    const count = streams.get(streamKey) ?? 0;
    if (count >= 3 || (!count && streams.size >= 500)) {
      throw new HttpError(429, 'STREAM_LIMIT', 'Close another tracking view and retry.');
    }
    streams.set(streamKey, count + 1);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let busy = false;
    let closed = false;
    const check = async () => {
      const current = await identity.verifyAccessToken(token);
      const trip = current && (await collection('trips').findOne(key));
      return Boolean(current && trip && (await canView(current, trip)));
    };
    const unsubscribe = bus.subscribe(async (event) => {
      if (
        busy ||
        closed ||
        !event.type.startsWith('trip.') ||
        event.scope.institutionId !== key.institutionId ||
        event.scope.tripId !== key._id
      )
        return;
      busy = true;
      try {
        if (!(await check())) {
          res.end();
          return;
        }
        if (
          !closed &&
          !res.write(
            'data: ' + JSON.stringify({ version: event.version, type: event.type }) + '\n\n',
          )
        )
          res.end();
      } catch {
        res.end();
      } finally {
        busy = false;
      }
    });
    const heartbeat = setInterval(() => {
      if (closed || busy) return;
      busy = true;
      void check()
        .then((allowed) => {
          if (!allowed || (!closed && !res.write(': heartbeat\n\n'))) res.end();
        })
        .catch(() => res.end())
        .finally(() => {
          busy = false;
        });
    }, 15_000);
    const end = setTimeout(() => res.end(), 4 * 60_000);
    res.once('close', () => {
      closed = true;
      const updated = (streams.get(streamKey) ?? 1) - 1;
      if (updated > 0) streams.set(streamKey, updated);
      else streams.delete(streamKey);
      unsubscribe();
      clearInterval(heartbeat);
      clearTimeout(end);
    });
    res.write(': connected\n\n');
  });

  router.get('/trips/:id', async (req, res) => {
    const principal = actor(res);
    const { collection } = await store.open();
    const trip =
      (await collection('trips').findOne({
        institutionId: principal.scope.institutionId,
        _id: id(req),
      })) ?? missing();
    if (!(await canView(principal, trip))) missing();
    sendData(res, tripDto(trip, principal));
  });
  for (const action of [
    'ready',
    'start',
    'end',
    'interrupt',
    'resume',
    'cancel',
    'assign-vehicle',
  ]) {
    router.post(
      '/trips/:id/' + action,
      mutate(async (ctx, req) => {
        const schema =
          action === 'start'
            ? z.strictObject({ deviceId: z.string().min(1).max(100) })
            : action === 'assign-vehicle'
            ? reason.extend({ vehicleId: entityIdSchema, driverId: entityIdSchema.optional() })
            : ['end', 'ready'].includes(action)
            ? z.strictObject({ reason: reasonInput.optional() })
            : reason;
        const input = parse(schema, req.body ?? {});
        const trip = await findTrip(ctx, req);
        const key = req.get('Idempotency-Key');
        const signature = JSON.stringify([trip._id, action, input]);
        const _id = createHash('sha256')
          .update(JSON.stringify([ctx.institutionId, ctx.actor.userId, key]))
          .digest('hex');
        const saved =
          key &&
          (await ctx
            .collection('idempotencyKeys')
            .findOne({ _id, institutionId: ctx.institutionId }, ctx.options));
        if (saved) {
          if (saved.signature !== signature)
            conflict('Idempotency key was already used for another action.');
          if (!(await canView(ctx.actor, trip))) missing();
          return tripDto(
            {
              ...saved.trip,
              tracking: saved.trip.tracking?.id === trip.tracking?.id ? trip.tracking : undefined,
            },
            ctx.actor,
          );
        }
        const updated = await updateTrip(ctx, trip, action, input);
        if (key)
          await ctx.collection('idempotencyKeys').insertOne(
            {
              _id,
              signature,
              trip: updated,
              institutionId: ctx.institutionId,
              expiresAt: new Date(Date.now() + 86_400_000),
            },
            ctx.options,
          );
        return tripDto(updated, ctx.actor);
      }),
    );
  }
  for (const [action, state] of [
    ['arrive', 'arrived'],
    ['skip', 'skipped'],
  ] as const) {
    router.post(
      '/trips/:id/stops/:sequence/' + action,
      mutate(async (ctx, req) =>
        tripDto(
          await recordStop(
            ctx,
            await findTrip(ctx, req),
            parse(z.coerce.number().int().min(1).max(100), req.params.sequence),
            state,
            parse(reason, req.body).reason,
          ),
          ctx.actor,
        ),
      ),
    );
  }
  router.post(
    '/trips/:id/location',
    mutate(
      async (ctx, req) => {
        const input = parse(
          z.union([locationInput, z.array(locationInput).min(1).max(50)]),
          req.body,
        );
        return ingest(ctx, await findTrip(ctx, req), Array.isArray(input) ? input : [input]);
      },
      200,
      false,
    ),
  );
  for (const part of ['location', 'trail', 'eta', 'disruptions']) {
    router.get('/trips/:id/' + part, async (req, res) => {
      const principal = actor(res);
      const { collection } = await store.open();
      const trip =
        (await collection('trips').findOne({
          institutionId: principal.scope.institutionId,
          _id: id(req),
        })) ?? missing();
      if (!(await canView(principal, trip))) missing();
      const key = { institutionId: trip.institutionId, tripId: trip._id };
      if (part === 'disruptions')
        return sendData(
          res,
          (
            await collection('disruptions').find(key).sort({ updatedAt: -1 }).limit(100).toArray()
          ).map(({ _id, kind, status, delayMinutes, updatedAt }) => ({
            id: _id,
            kind,
            status,
            delayMinutes,
            updatedAt,
          })),
        );
      if (part === 'trail') {
        if (
          principal.roles.includes('student') &&
          !isStaff(principal) &&
          trip.status !== 'in_progress'
        )
          return sendData(res, []);
        const trail = await collection('locationSamples')
          .find(key)
          .sort({ capturedAt: -1 })
          .limit(500)
          .toArray();
        return sendData(
          res,
          trail.reverse().map(({ capturedAt, longitude, latitude }) => ({
            capturedAt,
            coordinates: [longitude, latitude],
          })),
        );
      }
      const fix = trip.tracking
        ? await collection('latestLocations').findOne({
            ...key,
            _id: trip._id,
            sessionId: trip.tracking.id,
          })
        : null;
      const view = snapshot(trip, fix);
      sendData(res, part === 'eta' ? view.eta : view);
    });
  }
  router.post(
    '/trips/:id/disruptions',
    mutate(
      async (ctx, req) =>
        publicRow(
          await createIncident(ctx, await findTrip(ctx, req), parse(disruptionInput, req.body)),
        ),
      201,
    ),
  );
  router.patch(
    '/disruptions/:id',
    mutate(async (ctx, req) => {
      const input = parse(
        reason.extend({ status: z.enum(['acknowledged', 'resolved']) }),
        req.body,
      );
      return publicRow(await updateIncident(ctx, id(req), input.status, input.reason));
    }),
  );
  router.post(
    '/trips/:id/route-override',
    mutate(async (ctx, req) => {
      const body = parse(setup(routeInput), req.body);
      return tripDto(
        await overrideRoute(ctx, await findTrip(ctx, req), body.record, body.reason),
        ctx.actor,
      );
    }),
  );
  router.get('/ops/fleet', async (req, res) => {
    const principal = actor(res);
    if (!isStaff(principal)) denied();
    const query = parse(tripList, req.query);
    const { collection } = await store.open();
    const institutionId = principal.scope.institutionId;
    const rows = await collection('trips')
      .find({
        institutionId,
        ...(query.status && { status: query.status }),
        ...(query.date && { date: query.date }),
        ...(query.cursor && { _id: { $gt: query.cursor } }),
        ...(isAdmin(principal)
          ? query.serviceId && { serviceId: query.serviceId }
          : {
              serviceId: {
                $in: principal.scope.serviceIds.filter(
                  (service) => !query.serviceId || query.serviceId === service,
                ),
              },
            }),
      })
      .sort({ _id: 1 })
      .limit(query.limit + 1)
      .toArray();
    const trips = rows.slice(0, query.limit);
    const tripIds = trips.map((trip) => trip._id);
    const [fixes, incidents] = await Promise.all([
      collection('latestLocations')
        .find({ institutionId, _id: { $in: tripIds } })
        .toArray(),
      collection('disruptions')
        .find({ institutionId, tripId: { $in: tripIds }, status: { $ne: 'resolved' } })
        .toArray(),
    ]);
    const byTrip = new Map(fixes.map((fix) => [fix.tripId, fix]));
    sendData(
      res,
      trips.map((trip) => {
        const fix = byTrip.get(trip._id);
        const open = incidents.filter((incident) => incident.tripId === trip._id);
        return {
          trip: tripDto(trip, principal),
          location: snapshot(trip, fix?.sessionId === trip.tracking?.id ? fix ?? null : null),
          incidents: open.length,
          delayed: open.some((incident) => incident.kind === 'delay'),
        };
      }),
      { nextCursor: rows.length > query.limit ? trips.at(-1)!._id : null },
    );
  });
  router.get('/ops/health', async (_req, res) => {
    const principal = actor(res);
    if (!isAdmin(principal)) denied();
    const { collection, connection } = await store.open();
    const key = { institutionId: principal.scope.institutionId };
    const [pending, retrying, incidents, active, sampleCount] = await Promise.all([
      collection('outbox').countDocuments({ ...key, deliveredAt: { $exists: false } }),
      collection('outbox').countDocuments({
        ...key,
        deliveredAt: { $exists: false },
        attempts: { $gt: 0 },
      }),
      collection('disruptions').countDocuments({ ...key, status: { $ne: 'resolved' } }),
      collection('trips').countDocuments({ ...key, status: 'in_progress' }),
      collection('locationSamples').countDocuments(key),
    ]);
    sendData(res, {
      database: connection.readyState === 1 ? 'connected' : 'unavailable',
      outbox: { pending, retrying },
      incidents,
      active,
      sampleCount,
    });
  });
  return router;
}
