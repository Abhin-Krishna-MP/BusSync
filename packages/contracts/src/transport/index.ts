import { z } from 'zod';
import { entityIdSchema, serviceDateSchema, utcTimestampSchema } from '../common/index.js';

export const healthSchema = z.object({ status: z.literal('ok') });

export const travelDirectionSchema = z.enum(['morning', 'evening']);
export const tripStatusSchema = z.enum([
  'scheduled',
  'ready',
  'in_progress',
  'completed',
  'interrupted',
  'cancelled',
]);
export const locationStateSchema = z.enum(['awaiting_gps', 'live', 'stale', 'offline', 'ended']);

const positionSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export const stopPointSchema = z.strictObject({
  type: z.literal('Point'),
  coordinates: positionSchema,
});
export const routeLineSchema = z.strictObject({
  type: z.literal('LineString'),
  coordinates: z.array(positionSchema).min(2),
});

export type TravelDirection = z.infer<typeof travelDirectionSchema>;
export type TripStatus = z.infer<typeof tripStatusSchema>;
export type LocationState = z.infer<typeof locationStateSchema>;

export type HealthStatus = z.infer<typeof healthSchema>;

export const serviceInput = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{1,24}$/),
  name: z.string().trim().min(1).max(100),
});
export const vehicleInput = z.strictObject({
  registration: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{1,24}$/),
  capacity: z.number().int().min(1).max(200),
  status: z.enum(['available', 'maintenance']).default('available'),
});
export const stopInput = z.strictObject({
  name: z.string().trim().min(1).max(100),
  point: stopPointSchema,
});
export const reasonInput = z.string().trim().min(1).max(500);
export const routeInput = z
  .strictObject({
    direction: travelDirectionSchema,
    effectiveFrom: serviceDateSchema,
    geometry: routeLineSchema.extend({ coordinates: z.array(positionSchema).min(2).max(3000) }),
    stops: z
      .array(
        z.strictObject({
          stopId: entityIdSchema,
          offsetMinutes: z.number().int().min(0).max(720),
          radiusMetres: z.number().int().min(15).max(500),
        }),
      )
      .min(2)
      .max(100),
  })
  .refine(
    ({ stops }) =>
      new Set(stops.map((stop) => stop.stopId)).size === stops.length &&
      stops.every(
        (stop, index) => index === 0 || stop.offsetMinutes > stops[index - 1]!.offsetMinutes,
      ),
    'Stops must be distinct and offset minutes strictly increasing.',
  );

export const timeInput = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const scheduleInput = z
  .strictObject({
    serviceId: entityIdSchema,
    direction: travelDirectionSchema,
    startTime: timeInput,
    durationMinutes: z.number().int().positive().max(720),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    effectiveFrom: serviceDateSchema,
    effectiveThrough: serviceDateSchema.optional(),
    driverId: entityIdSchema,
    vehicleId: entityIdSchema,
  })
  .refine(
    (s) => !s.effectiveThrough || s.effectiveFrom <= s.effectiveThrough,
    'Invalid effective period.',
  );

export const calendarInput = z.strictObject({
  scheduleId: entityIdSchema,
  date: serviceDateSchema,
  cancelled: z.boolean(),
  startTime: timeInput.optional(),
  reason: reasonInput,
});
export const locationInput = z.strictObject({
  sessionId: entityIdSchema,
  deviceId: z.string().min(1).max(100),
  sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  capturedAt: utcTimestampSchema,
  longitude: z.number().min(-180).max(180),
  latitude: z.number().min(-90).max(90),
  accuracy: z.number().min(0).max(100),
  speed: z.number().min(0).max(60).optional(),
  heading: z.number().min(0).lt(360).optional(),
});
export const disruptionInput = z
  .strictObject({
    kind: z.enum(['delay', 'breakdown', 'detour', 'other']),
    reason: reasonInput,
    delayMinutes: z.number().int().positive().max(720).optional(),
  })
  .refine(
    (d) => d.kind !== 'delay' || d.delayMinutes !== undefined,
    'A delay estimate is required.',
  );

export type LocationInput = z.infer<typeof locationInput>;
