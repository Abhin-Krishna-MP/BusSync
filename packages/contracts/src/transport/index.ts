import { z } from 'zod';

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
