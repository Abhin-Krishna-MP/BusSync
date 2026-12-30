import { z } from 'zod';

export const leaveStateSchema = z.enum(['expected', 'not_travelling']);
export const boardingStateSchema = z.enum(['unconfirmed', 'boarded', 'not_boarded']);

export type LeaveState = z.infer<typeof leaveStateSchema>;
export type BoardingState = z.infer<typeof boardingStateSchema>;

export const announcementSeveritySchema = z.enum(['info', 'warning', 'critical']);
export const communityModeSchema = z.enum(['discussion', 'announcements_only']);
export const leaveReasonSchema = z.enum(['personal', 'academic', 'other']);
export const leaveReportSchema = z.object({
  id: z.string(),
  serviceDate: z.iso.date(),
  direction: z.enum(['morning', 'evening']),
  serviceId: z.string(),
  state: leaveStateSchema,
  reasonCategory: leaveReasonSchema.optional(),
  reportedAt: z.iso.datetime(),
  editable: z.boolean().optional(),
});
export const manifestRowSchema = z.object({
  studentId: z.string(),
  stopId: z.string(),
  name: z.string(),
  leaveState: leaveStateSchema,
  boardingState: boardingStateSchema,
  version: z.number().int(),
});
export const manifestCountsSchema = z.object({
  expected: z.number(),
  notTravelling: z.number(),
  unconfirmed: z.number(),
  boarded: z.number(),
  notBoarded: z.number(),
});
export const communitySchema = z.object({
  id: z.string(),
  serviceId: z.string(),
  name: z.string(),
  mode: communityModeSchema,
  canWrite: z.boolean(),
  canManage: z.boolean(),
  lastReadAt: z.iso.datetime().optional(),
  muted: z.boolean().optional(),
  unread: z.boolean().optional(),
});
export const messageSchema = z.object({
  id: z.string(),
  authorName: z.string(),
  text: z.string(),
  createdAt: z.iso.datetime(),
  state: z.enum(['visible', 'removed']),
  reported: z.boolean().optional(),
  own: z.boolean(),
});
export const announcementSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  severity: announcementSeveritySchema,
  pinned: z.boolean(),
  status: z.enum(['draft', 'published', 'retracted']),
  effectiveAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  serviceIds: z.array(z.string()),
  tripIds: z.array(z.string()),
  audience: z.enum(['services', 'trips', 'fleet']),
  delivery: z.enum(['draft', 'queued', 'inbox', 'retracted']),
});
export const notificationSchema = z.object({
  id: z.string(),
  title: z.string(),
  message: z.string(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().optional(),
  severity: announcementSeveritySchema,
  href: z.string(),
  pushState: z.enum(['pending', 'accepted', 'failed', 'disabled']),
});

/** The read-only transport projection consumed by the people and engagement portals. */
export const journeyPresentationSchema = z.object({
  serviceName: z.string().min(1).max(120).optional(),
  stopName: z.string().min(1).max(120).optional(),
  vehicleLabel: z.string().min(1).max(80).optional(),
  locationState: z.enum(['awaiting_gps', 'live', 'stale', 'offline', 'ended']).optional(),
  observedAt: z.iso.datetime().optional(),
  reportedDelayMinutes: z.number().int().min(0).max(1440).optional(),
  disruptionState: z.enum(['open', 'acknowledged', 'resolved']).optional(),
  stopEta: z
    .object({
      stopId: z.string(),
      earliest: z.iso.datetime(),
      latest: z.iso.datetime(),
    })
    .optional(),
});

export const operationsPresentationSchema = z.object({
  measuredAt: z.iso.datetime(),
  vehicles: z.number().int().nonnegative().nullable(),
  routes: z.number().int().nonnegative().nullable(),
  activeTrips: z.number().int().nonnegative().nullable(),
  staleTrips: z.number().int().nonnegative().nullable(),
  disruptions: z
    .array(
      z.object({
        id: z.string(),
        serviceName: z.string(),
        title: z.string(),
        state: z.enum(['open', 'acknowledged', 'resolved']),
        occurredAt: z.iso.datetime(),
      }),
    )
    .max(20),
});

export type JourneyPresentation = z.output<typeof journeyPresentationSchema>;
export type OperationsPresentation = z.output<typeof operationsPresentationSchema>;

/** Payload for an operational notice requested by the trusted transport workflow. */
export const operationalNoticeDataSchema = z.strictObject({
  category: z.enum(['cancellation', 'delay', 'breakdown', 'route_change', 'vehicle_change']),
  state: z.enum(['active', 'resolved']).default('active'),
  delayMinutes: z.number().int().min(0).max(1440).optional(),
});
