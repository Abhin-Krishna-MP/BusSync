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
