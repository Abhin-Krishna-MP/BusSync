import { z } from 'zod';

export const API_BASE_PATH = '/api/v1';
export const SERVICE_TIME_ZONE = 'Asia/Kolkata';

export const entityIdSchema = z.string().regex(/^[a-f0-9]{24}$/);
export const utcTimestampSchema = z.iso.datetime();
export const serviceDateSchema = z.iso.date();
export const paginationQuerySchema = z.strictObject({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().optional(),
});
export const cursorPageSchema = z.strictObject({
  nextCursor: z.string().min(1).nullable(),
});

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1),
  }),
});

export function apiResponseSchema<T extends z.ZodType>(data: T) {
  return z.object({ data, meta: z.record(z.string(), z.unknown()).optional() });
}

export const eventScopeSchema = z.strictObject({
  institutionId: entityIdSchema,
  serviceId: entityIdSchema.optional(),
  tripId: entityIdSchema.optional(),
  communityId: entityIdSchema.optional(),
});

export const eventEnvelopeSchema = z.strictObject({
  eventId: z.string().min(1),
  type: z.string().min(1),
  version: z.number().int().positive(),
  occurredAt: utcTimestampSchema,
  scope: eventScopeSchema,
  data: z.json(),
});

export type EntityId = z.infer<typeof entityIdSchema>;
export type UtcTimestamp = z.infer<typeof utcTimestampSchema>;
export type ServiceDate = z.infer<typeof serviceDateSchema>;
export type CursorPage = z.infer<typeof cursorPageSchema>;
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
export type ApiResponse<T> = { data: T; meta?: Record<string, unknown> };
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
