import { Router } from 'express';
import { z } from 'zod';
import {
  capabilitySchema,
  emailSchema,
  entityIdSchema,
  institutionPolicySchema,
  userRoleSchema,
  type EventEnvelope,
  type UserProfile,
  type Principal,
} from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import { digest, token } from '../auth/secrets.js';
import type { AccessEvents } from '../auth/access-events.js';
import type { Audit } from '../audit/index.js';
import { inspectCsv } from './csv.js';
import {
  actor,
  conflict,
  duplicate,
  forbidden,
  institutionOf,
  missing,
  newId,
  pageQuery,
  requestId,
  sendPage,
  unavailable,
  type Storage,
  type TenantRow,
  type Transaction,
} from './storage.js';

const nameSchema = z.string().trim().min(1).max(100);
const reasonSchema = z.string().trim().min(3).max(240);
const scopeFields = {
  roles: z
    .array(userRoleSchema)
    .min(1)
    .max(4)
    .transform((roles) => [...new Set(roles)]),
  serviceIds: z
    .array(entityIdSchema)
    .max(100)
    .transform((ids) => [...new Set(ids)]),
  capabilities: z
    .array(capabilitySchema)
    .max(12)
    .transform((caps) => [...new Set(caps)]),
};
const profileFields = {
  name: nameSchema,
  studentNumber: z.string().trim().min(1).max(40),
  employeeId: z.string().trim().min(1).max(40),
  department: z.string().trim().max(80),
  year: z.number().int().min(1).max(10),
  phone: z.string().trim().max(32),
};
const createSchema = z.strictObject({
  ...z.object(profileFields).partial().shape,
  name: nameSchema,
  email: emailSchema,
  roles: scopeFields.roles,
  serviceIds: scopeFields.serviceIds.default([]),
  capabilities: scopeFields.capabilities.default([]),
  reason: reasonSchema,
});
const updateSchema = z.strictObject({
  ...z.object({ ...profileFields, ...scopeFields }).partial().shape,
  reason: reasonSchema,
});
const preferencesSchema = z.strictObject({ push: z.boolean(), approachingStop: z.boolean() });
const csvSchema = z.strictObject({ csv: z.string().min(1).max(55_000) });

interface Institution extends TenantRow, z.input<typeof institutionPolicySchema> {}
export interface UserRow extends TenantRow, Omit<UserProfile, 'id'> {
  passwordHash?: string;
  tokenVersion: number;
  mfaSecret?: string;
  lastMfaStep?: number;
  setup?: { hash: string; expiresAt: Date; kind: 'invite' | 'reset' };
}

export function userProfile(user: UserRow): UserProfile {
  const {
    _id,
    name,
    email,
    roles,
    status,
    serviceIds,
    capabilities,
    studentNumber,
    employeeId,
    department,
    year,
    phone,
    preferences,
  } = user;
  return {
    id: _id,
    name,
    email,
    roles,
    status,
    serviceIds,
    capabilities,
    studentNumber,
    employeeId,
    department,
    year,
    phone,
    preferences,
  };
}

export function toPrincipal(user: UserRow): Principal {
  return {
    userId: user._id,
    roles: user.roles,
    scope: {
      institutionId: user.institutionId,
      serviceIds: user.serviceIds,
      capabilities: user.capabilities,
    },
  };
}

function admin(principal: Principal) {
  if (!principal.roles.includes('admin')) throw forbidden();
}

export function createUsers(
  storage: Storage,
  audit: Audit,
  availableServices?: (institutionId: string) => Promise<Set<string>>,
  accessEvents?: AccessEvents,
) {
  const users = storage.collection<UserRow>('users', [
    { key: { email: 1 }, unique: true },
    {
      key: { institutionId: 1, studentNumber: 1 },
      unique: true,
      partialFilterExpression: { studentNumber: { $type: 'string' } },
    },
    {
      key: { institutionId: 1, employeeId: 1 },
      unique: true,
      partialFilterExpression: { employeeId: { $type: 'string' } },
    },
    { key: { 'setup.hash': 1 }, unique: true, sparse: true },
    { key: { institutionId: 1, _id: -1 } },
    { key: { institutionId: 1, roles: 1, status: 1 } },
  ]);
  const institutions = storage.collection<Institution>('institutions');
  interface ImportRow extends TenantRow {
    actorId: string;
    expiresAt: Date;
    imported: number;
  }
  const imports = storage.collection<ImportRow>('studentImports', [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
  interface PreviewRow extends TenantRow {
    actorId: string;
    fingerprint: string;
    expiresAt: Date;
  }
  const previews = storage.collection<PreviewRow>('studentImportPreviews', [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);

  async function find(institutionId: string, id: string, session?: Transaction) {
    return (await users()).findOne({ _id: id, institutionId }, { session });
  }

  async function settings(institutionId: string) {
    const stored = await (await institutions()).findOne({ _id: institutionId });
    const fields = {
      name: stored?.name ?? 'Busync',
      supportEmail: stored?.supportEmail ?? '',
      supportPhone: stored?.supportPhone,
      leaveCutoffMinutes: stored?.leaveCutoffMinutes ?? 30,
      changeRequestsEnabled: stored?.changeRequestsEnabled,
      approachingAlertsEnabled: stored?.approachingAlertsEnabled,
      approachingDistanceMeters: stored?.approachingDistanceMeters,
      approachingEtaSeconds: stored?.approachingEtaSeconds,
      approachingFreshnessSeconds: stored?.approachingFreshnessSeconds,
    };
    return institutionPolicySchema.parse(fields);
  }

  function issueSetup(kind: 'invite' | 'reset') {
    const code = token();
    const expiresAt = new Date(Date.now() + (kind === 'invite' ? 7 * 24 : 1) * 3_600_000);
    return { code, setup: { hash: digest(code), expiresAt, kind } };
  }

  async function provision(
    institutionId: string,
    input: Omit<z.output<typeof createSchema>, 'reason'>,
    session?: Transaction,
  ) {
    const { code, setup } = issueSetup('invite');
    const user: UserRow = {
      _id: newId(),
      institutionId,
      ...input,
      status: 'invited',
      tokenVersion: 0,
      setup,
      preferences: { push: false, approachingStop: true },
    };
    try {
      await (await users()).insertOne(user, { session });
    } catch (error) {
      if (duplicate(error))
        throw conflict('That email, student number or employee ID is already in use.');
      throw error;
    }
    return { profile: userProfile(user), code };
  }

  async function preview(institutionId: string, csv: string, session?: Transaction) {
    const rows = inspectCsv(csv);
    const valid = rows.flatMap((row) => (row.value ? [row.value] : []));
    if (!valid.length) return rows;
    const matches = await (
      await users()
    )
      .find(
        {
          $or: [
            { email: { $in: valid.map(({ email }) => email) } },
            {
              institutionId,
              studentNumber: { $in: valid.map(({ studentNumber }) => studentNumber) },
            },
          ],
        },
        { session, projection: { email: 1, studentNumber: 1, institutionId: 1 } },
      )
      .toArray();
    const emails = new Set(matches.map(({ email }) => email));
    const numbers = new Set(
      matches
        .filter((row) => row.institutionId === institutionId)
        .map(({ studentNumber }) => studentNumber),
    );
    return rows.map((row) =>
      row.value && (emails.has(row.value.email) || numbers.has(row.value.studentNumber))
        ? { row: row.row, error: 'Email or student number is already provisioned.' }
        : row,
    );
  }

  async function validateScope(
    institutionId: string,
    roleScope: Pick<UserRow, 'roles' | 'serviceIds' | 'capabilities'>,
    checkServiceIds: boolean,
  ) {
    if (
      (roleScope.capabilities.length || roleScope.serviceIds.length) &&
      !roleScope.roles.includes('staff')
    ) {
      throw conflict('Service scopes and staff permissions require the staff role.');
    }
    if (checkServiceIds && roleScope.serviceIds.length) {
      if (!availableServices)
        throw unavailable(
          'Connect the institution’s transport service before granting service access.',
        );
      const available = await availableServices(institutionId);
      if (roleScope.serviceIds.some((id) => !available.has(id)))
        throw conflict('Choose services belonging to this institution.');
    }
  }

  const router = Router();

  router.get('/users', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const { cursor, limit } = pageQuery(request);
    const term =
      typeof request.query.search === 'string' ? request.query.search.trim().slice(0, 80) : '';
    const pattern = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const role =
      request.query.role === undefined ? undefined : validate(userRoleSchema, request.query.role);
    const rows = await (
      await users()
    )
      .find({
        institutionId: institutionOf(principal),
        ...(cursor && { _id: { $lt: cursor } }),
        ...(role && { roles: role }),
        ...(pattern && {
          $or: ['email', 'name', 'studentNumber'].map((key) => ({
            [key]: { $regex: pattern, $options: 'i' },
          })),
        }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    sendPage(response, rows, limit, userProfile);
  });

  router.post('/users', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const { reason, ...input } = validate(createSchema, request.body);
    await validateScope(institutionOf(principal), input, true);
    const result = await storage.transaction(async (session) => {
      const created = await provision(institutionOf(principal), input, session);
      await audit.append(
        principal,
        'user.invited',
        created.profile.id,
        ['roles', 'serviceIds', 'capabilities'],
        response.locals.requestId,
        session,
        reason,
      );
      return created;
    });
    sendData(response.status(201), result);
  });

  router.patch('/users/:id', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const id = requestId(request.params.id);
    const { reason, ...fields } = validate(updateSchema, request.body);
    if (id === principal.userId && (fields.roles || fields.capabilities || fields.serviceIds))
      throw forbidden();
    const rightsChanged =
      fields.roles !== undefined ||
      fields.serviceIds !== undefined ||
      fields.capabilities !== undefined;
    let result: { profile: UserProfile; accessEvent?: EventEnvelope };
    try {
      result = await storage.transaction(async (session) => {
        const existing = await find(institutionOf(principal), id, session);
        if (!existing) throw missing();
        const changedRights = (['roles', 'serviceIds', 'capabilities'] as const).some((field) => {
          const next = fields[field];
          return (
            next &&
            (next.length !== existing[field].length ||
              next.some((value: string) => !(existing[field] as string[]).includes(value)))
          );
        });
        if (rightsChanged) {
          await validateScope(
            existing.institutionId,
            { ...existing, ...fields },
            !!fields.serviceIds?.some((serviceId) => !existing.serviceIds.includes(serviceId)),
          );
        }
        const changed = await (
          await users()
        ).findOneAndUpdate(
          {
            _id: id,
            institutionId: institutionOf(principal),
          },
          { $set: fields, ...(changedRights && { $inc: { tokenVersion: 1 } }) },
          { returnDocument: 'after', session },
        );
        if (!changed) throw missing();
        await audit.append(
          principal,
          'user.updated',
          id,
          Object.keys(fields),
          response.locals.requestId,
          session,
          reason,
        );
        const accessEvent = changedRights
          ? await accessEvents?.stage(
              {
                institutionId: changed.institutionId,
                userId: id,
                reason: 'account',
                version: changed.tokenVersion,
              },
              session,
            )
          : undefined;
        return { profile: userProfile(changed), accessEvent };
      });
    } catch (error) {
      if (duplicate(error)) throw conflict('That student number or employee ID is already in use.');
      throw error;
    }
    await accessEvents?.committed(result.accessEvent);
    sendData(response, result.profile);
  });

  router.post('/users/:id/:action', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const id = requestId(request.params.id);
    const action = validate(z.enum(['disable', 'reset', 'reinvite']), request.params.action);
    if (id === principal.userId) throw forbidden();
    const { reason } = validate(z.strictObject({ reason: reasonSchema }), request.body);
    const result = await storage.transaction(async (session) => {
      const user = await find(institutionOf(principal), id, session);
      if (!user) throw missing();
      if (action === 'reset' && user.status !== 'active')
        throw conflict('Only active accounts can reset their password.');
      if (action === 'reset' && user.roles.includes('admin') && !user.mfaSecret) throw forbidden();
      if (action === 'reinvite' && user.status === 'active')
        throw conflict('Use password reset for an active account.');
      if (
        action === 'reinvite' &&
        user.passwordHash &&
        user.roles.includes('admin') &&
        !user.mfaSecret
      )
        throw forbidden();
      const grant =
        action !== 'disable' ? issueSetup(action === 'reset' ? 'reset' : 'invite') : undefined;
      await (
        await users()
      ).updateOne(
        { _id: id, institutionId: user.institutionId },
        {
          $inc: { tokenVersion: 1 },
          ...(grant && {
            $set: {
              setup: grant.setup,
              ...(action === 'reinvite' && { status: 'invited' as const }),
            },
          }),
          ...(!grant && { $set: { status: 'disabled' as const }, $unset: { setup: '' } }),
        },
        { session },
      );
      await audit.append(
        principal,
        `user.${action}`,
        id,
        ['status', 'credentials'],
        response.locals.requestId,
        session,
        reason,
      );
      const accessEvent = await accessEvents?.stage(
        {
          institutionId: user.institutionId,
          userId: id,
          reason: 'account',
          version: user.tokenVersion + 1,
        },
        session,
      );
      return {
        accessEvent,
        data: {
          code: grant?.code,
          status: grant ? (action === 'reinvite' ? 'invited' : user.status) : 'disabled',
        },
      };
    });
    await accessEvents?.committed(result.accessEvent);
    sendData(response, result.data);
  });

  router.post('/students/import/preview', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const { csv } = validate(csvSchema, request.body);
    const institutionId = institutionOf(principal);
    const rows = await preview(institutionId, csv);
    const previewId = newId();
    await (
      await previews()
    ).insertOne({
      _id: previewId,
      institutionId,
      actorId: principal.userId,
      fingerprint: digest(csv),
      expiresAt: new Date(Date.now() + 30 * 60_000),
    });
    sendData(response, { previewId, rows });
  });

  router.post('/students/import/commit', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const institutionId = institutionOf(principal);
    const { csv, previewId } = validate(
      csvSchema.extend({ previewId: entityIdSchema }),
      request.body,
    );
    const fingerprint = digest(csv);
    const scanned = await (
      await previews()
    ).findOne({
      _id: previewId,
      institutionId,
      actorId: principal.userId,
      fingerprint,
      expiresAt: { $gt: new Date() },
    });
    if (!scanned) throw conflict('Preview this file again before importing.');
    const id = digest(`${institutionId}:${fingerprint}`);
    const result = await storage
      .transaction(async (session) => {
        const ledger = await imports();
        const previous = await ledger.findOne({ _id: id }, { session });
        if (previous) return { imported: previous.imported, replayed: true, invitations: [] };
        const rows = await preview(institutionId, csv, session);
        const invitations = [];
        for (const row of rows) {
          if (!row.value) continue;
          invitations.push(
            await provision(
              institutionId,
              {
                ...row.value,
                roles: ['student'],
                serviceIds: [],
                capabilities: [],
              },
              session,
            ),
          );
        }
        await ledger.insertOne(
          {
            _id: id,
            institutionId,
            actorId: principal.userId,
            expiresAt: new Date(Date.now() + 30 * 86_400_000),
            imported: invitations.length,
          },
          { session },
        );
        await audit.append(
          principal,
          'students.imported',
          institutionId,
          ['students'],
          response.locals.requestId,
          session,
        );
        return { imported: invitations.length, replayed: false, invitations };
      })
      .catch(async (error: unknown) => {
        const previous = await (await imports()).findOne({ _id: id });
        if (previous) return { imported: previous.imported, replayed: true, invitations: [] };
        throw error;
      });
    sendData(response, result);
  });

  router.get('/institution', async (_request, response) => {
    const policy = await settings(institutionOf(actor(response)));
    sendData(response, policy);
  });

  router.patch('/institution', async (request, response) => {
    const principal = actor(response);
    admin(principal);
    const changes = validate(institutionPolicySchema.partial(), request.body);
    const supplied = Object.fromEntries(
      Object.entries(changes).filter(([field]) => Object.hasOwn(request.body, field)),
    );
    const institutionId = institutionOf(principal);
    await storage.transaction(async (session) => {
      await (
        await institutions()
      ).updateOne(
        { _id: institutionId },
        {
          $set: { ...supplied, institutionId },
        },
        { upsert: true, session },
      );
      await audit.append(
        principal,
        'institution.settings',
        institutionId,
        Object.keys(supplied),
        response.locals.requestId,
        session,
      );
    });
    sendData(response, await settings(institutionId));
  });

  router.patch('/me/profile', async (request, response) => {
    const principal = actor(response);
    const fields = validate(
      z.strictObject({
        phone: profileFields.phone.optional(),
        preferences: preferencesSchema.optional(),
      }),
      request.body,
    );
    const user = await (
      await users()
    ).findOneAndUpdate(
      {
        _id: principal.userId,
        institutionId: institutionOf(principal),
        status: 'active',
      },
      { $set: fields },
      { returnDocument: 'after' },
    );
    if (!user) throw missing();
    sendData(response, userProfile(user));
  });

  return { users, institutions, imports, previews, find, settings, provision, router };
}

export type Users = ReturnType<typeof createUsers>;
