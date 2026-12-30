import {
  assignmentSchema,
  directionSchema,
  institutionPolicySchema,
  journeyPresentationSchema,
  locationStateSchema,
  tripStatusSchema,
} from '@busync/contracts';
import { z } from 'zod';

const stop = z.object({ id: z.string(), name: z.string() });
const stops = z.object({ morning: z.array(stop).optional(), evening: z.array(stop).optional() });
export const optionsSchema = z.object({
  connected: z.boolean(),
  services: z.array(z.object({ id: z.string(), name: z.string(), code: z.string(), stops })),
});

export const tripSchema = z.object({
  id: z.string(),
  institutionId: z.string(),
  serviceId: z.string(),
  driverId: z.string().optional(),
  serviceDate: z.iso.date(),
  direction: directionSchema,
  status: tripStatusSchema,
  plannedStartAt: z.iso.datetime(),
  stopIds: z.array(z.string()),
  pickupStopId: z.string().optional(),
  canTrack: z.boolean().optional(),
  presentation: journeyPresentationSchema.optional(),
});

export const journeyLocationSchema = z.object({
  state: locationStateSchema,
  point: z.object({ capturedAt: z.iso.datetime() }).nullable(),
});

export const myTransportSchema = z.object({
  assignments: z.array(
    assignmentSchema.extend({
      serviceName: z.string().optional(),
      stopName: z.string().optional(),
    }),
  ),
  journeys: z.array(tripSchema),
  connected: z.boolean(),
});
export { institutionPolicySchema as institutionSchema };
export type Direction = z.infer<typeof directionSchema>;
