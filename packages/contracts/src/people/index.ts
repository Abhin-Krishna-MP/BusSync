import { z } from 'zod';
import { entityIdSchema } from '../common/index.js';

export const userRoleSchema = z.enum(['student', 'driver', 'staff', 'admin']);

export const permissionScopeSchema = z.strictObject({
  institutionId: entityIdSchema,
  serviceIds: z.array(entityIdSchema),
  capabilities: z.array(z.string().min(1)),
});

export const principalSchema = z.strictObject({
  userId: entityIdSchema,
  roles: z.array(userRoleSchema).min(1),
  scope: permissionScopeSchema,
});

export type UserRole = z.infer<typeof userRoleSchema>;
export type PermissionScope = z.infer<typeof permissionScopeSchema>;
export type Principal = z.infer<typeof principalSchema>;

export const emailSchema = z.email().trim().toLowerCase().max(254);
export const passwordSchema = z.string().min(12).max(128);
export const capabilitySchema = z.enum([
  'assignments.manage',
  'leave.manage',
  'attendance.manage',
  'communities.manage',
  'announcements.manage',
  'reports.view',
]);

export const userProfileSchema = z.object({
  id: entityIdSchema,
  name: z.string(),
  email: emailSchema,
  roles: z.array(userRoleSchema),
  status: z.enum(['invited', 'active', 'disabled']),
  serviceIds: z.array(entityIdSchema),
  capabilities: z.array(capabilitySchema),
  studentNumber: z.string().optional(),
  employeeId: z.string().optional(),
  department: z.string().optional(),
  year: z.number().optional(),
  phone: z.string().optional(),
  preferences: z.object({ push: z.boolean(), approachingStop: z.boolean() }),
});

export const sessionSchema = z.object({
  accessToken: z.string(),
  expiresAt: z.iso.datetime(),
  refreshToken: z.string().optional(),
  principal: principalSchema,
  profile: userProfileSchema,
});

export const loginResultSchema = z.union([
  sessionSchema,
  z.object({
    challenge: z.string(),
    setupSecret: z.string().optional(),
    setupUri: z.string().optional(),
  }),
]);

export const directionSchema = z.enum(['morning', 'evening']);

export const assignmentSchema = z.object({
  id: entityIdSchema,
  studentId: entityIdSchema,
  serviceId: entityIdSchema,
  stopId: entityIdSchema,
  direction: directionSchema,
  activeFrom: z.iso.date(),
  activeTo: z.iso.date().optional(),
  archived: z.boolean().optional(),
  archivedAt: z.iso.datetime().optional(),
});

export const changeRequestSchema = z.object({
  id: entityIdSchema,
  studentId: entityIdSchema,
  serviceId: entityIdSchema,
  stopId: entityIdSchema,
  direction: directionSchema,
  effectiveDate: z.iso.date(),
  state: z.enum(['submitted', 'approved', 'rejected', 'cancelled']),
  note: z.string().optional(),
  decisionNote: z.string().optional(),
  createdAt: z.iso.datetime(),
});

export type UserProfile = z.infer<typeof userProfileSchema>;
export type Capability = z.infer<typeof capabilitySchema>;
export type UserSession = z.infer<typeof sessionSchema>;
