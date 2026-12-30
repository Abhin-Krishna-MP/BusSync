import { Router } from 'express';
import { z } from 'zod';
import { communityModeSchema, type EventEnvelope, type Principal } from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import { sendData } from '../../utils/http.js';
import type { Assignments } from '../assignments/index.js';
import type { Audit } from '../audit/index.js';
import type { Users } from '../users/index.js';
import {
  actor,
  assertManage,
  canManage,
  conflict,
  duplicate,
  forbidden,
  institutionOf,
  missing,
  newId,
  pageQuery,
  requestId,
  sendPage,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';

interface Community extends TenantRow {
  serviceId: string;
  name: string;
  mode: z.infer<typeof communityModeSchema>;
  version: number;
  archived?: boolean;
}
interface Membership extends TenantRow {
  communityId: string;
  userId: string;
  revoked?: boolean;
  muted?: boolean;
  lastReadAt?: string;
}
interface Message extends TenantRow {
  communityId: string;
  authorId: string;
  authorName: string;
  text: string;
  state: 'visible' | 'removed';
  createdAt: string;
  clientMessageId: string;
  reported?: boolean;
}
const textSchema = z.string().trim().min(1).max(1200);
const note = z.string().trim().min(3).max(240);

export type Emit = (event: EventEnvelope) => Promise<void>;

export function createCommunities(
  storage: Storage,
  assignments: Assignments,
  people: Users,
  audit: Audit,
  emit: Emit,
  throttle: (namespace: string, id: string, ceiling: number, window: number) => Promise<void>,
) {
  const communities = storage.collection<Community>('communities', [
    { key: { institutionId: 1, serviceId: 1 }, unique: true },
  ]);
  const memberships = storage.collection<Membership>('communityMemberships', [
    { key: { institutionId: 1, communityId: 1, userId: 1 }, unique: true },
  ]);
  const messages = storage.collection<Message>('messages', [
    { key: { institutionId: 1, communityId: 1, _id: -1 } },
    { key: { institutionId: 1, communityId: 1, authorId: 1, clientMessageId: 1 }, unique: true },
  ]);

  async function ensureCommunity(
    input: { institutionId: string; serviceId: string; name: string },
    session?: Transaction,
  ) {
    const { institutionId, serviceId, name } = input;
    const record = await (
      await communities()
    ).findOneAndUpdate(
      { institutionId, serviceId },
      {
        $setOnInsert: {
          _id: newId(),
          institutionId,
          serviceId,
          mode: 'announcements_only',
          version: 1,
        },
        $set: { name },
      },
      { upsert: true, returnDocument: 'after', session },
    );
    if (!record) throw conflict('The service community could not be provisioned.');
    return record;
  }

  async function allowed(principal: Principal, community: Community) {
    if (community.archived) return false;
    const current = await people.find(community.institutionId, principal.userId);
    if (
      current?.status !== 'active' ||
      institutionOf(principal) !== community.institutionId ||
      !(await assignments.access(principal, community.serviceId))
    )
      return false;
    if (principal.roles.includes('admin')) return true;
    const member = await (
      await memberships()
    ).findOne({
      institutionId: community.institutionId,
      communityId: community._id,
      userId: principal.userId,
    });
    return !member?.revoked;
  }

  async function byId(principal: Principal, id: string) {
    const community = await (
      await communities()
    ).findOne({ _id: id, institutionId: institutionOf(principal) });
    if (!community) throw missing();
    if (!(await allowed(principal, community))) throw forbidden();
    return community;
  }

  async function canSubscribe(principal: Principal, id: string) {
    const community = await (
      await communities()
    ).findOne({ _id: id, institutionId: institutionOf(principal) });
    return !!community && allowed(principal, community);
  }

  async function publishEvent(
    community: Community,
    type: string,
    data: Record<string, string>,
    version = 1,
  ) {
    await emit({
      eventId: newId(),
      type,
      version,
      data,
      occurredAt: new Date().toISOString(),
      scope: {
        institutionId: community.institutionId,
        serviceId: community.serviceId,
        communityId: community._id,
      },
    });
  }

  function messageDto(row: Message, user: Principal, manage: boolean) {
    return {
      id: row._id,
      authorName: row.state === 'visible' ? row.authorName : 'Moderator',
      text: row.state === 'visible' ? row.text : 'This message was removed.',
      state: row.state,
      createdAt: row.createdAt,
      own: row.authorId === user.userId,
      ...(manage && { reported: row.reported }),
    };
  }

  const router = Router();

  router.get('/communities', async (_request, response) => {
    const principal = actor(response);
    const institutionId = institutionOf(principal);
    const accessible = await assignments.accessibleServices(principal);
    const records = await (
      await communities()
    )
      .find({
        institutionId,
        archived: { $ne: true },
        ...(accessible && { serviceId: { $in: [...accessible] } }),
      })
      .sort({ name: 1 })
      .toArray();
    const members = await (await memberships())
      .find({ institutionId, userId: principal.userId })
      .toArray();
    const profile = new Map(members.map((row) => [row.communityId, row]));
    const result = [];
    for (const community of records) {
      const member = profile.get(community._id);
      const canManageGroup = canManage(principal, 'communities.manage', community.serviceId);
      if (member?.revoked && !principal.roles.includes('admin')) continue;
      const unread = await (
        await messages()
      ).findOne(
        {
          institutionId,
          communityId: community._id,
          state: 'visible',
          authorId: { $ne: principal.userId },
          createdAt: { $gt: member?.lastReadAt ?? '' },
        },
        { sort: { _id: -1 }, projection: { _id: 1 } },
      );
      result.push({
        id: community._id,
        serviceId: community.serviceId,
        name: community.name,
        mode: community.mode,
        canManage: canManageGroup,
        canWrite: community.mode === 'discussion' || canManageGroup,
        muted: member?.muted,
        lastReadAt: member?.lastReadAt,
        unread: !!unread,
      });
    }
    sendData(response, result);
  });

  router.get('/communities/:id/messages', async (request, response) => {
    const principal = actor(response);
    const community = await byId(principal, requestId(request.params.id));
    const { cursor, limit } = pageQuery(request);
    const before = request.query.before === undefined ? cursor : requestId(request.query.before);
    const rows = await (
      await messages()
    )
      .find({
        institutionId: community.institutionId,
        communityId: community._id,
        ...(before && { _id: { $lt: before } }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    sendPage(response, rows, limit, (row) =>
      messageDto(row, principal, canManage(principal, 'communities.manage', community.serviceId)),
    );
  });

  router.post('/communities/:id/messages', async (request, response) => {
    const principal = actor(response);
    const community = await byId(principal, requestId(request.params.id));
    const manage = canManage(principal, 'communities.manage', community.serviceId);
    if (community.mode !== 'discussion' && !manage) throw forbidden();
    const { text, clientMessageId } = validate(
      z.strictObject({ text: textSchema, clientMessageId: z.uuid() }),
      request.body,
    );
    await throttle('community-message', principal.userId, 20, 60_000);
    const profile = await people.find(community.institutionId, principal.userId);
    if (!profile) throw missing();
    const key = {
      communityId: community._id,
      institutionId: community.institutionId,
      authorId: principal.userId,
      clientMessageId,
    };
    const collection = await messages();
    const row: Message = {
      ...key,
      _id: newId(),
      createdAt: new Date().toISOString(),
      text,
      state: 'visible',
      authorName: profile.name,
    };
    try {
      await collection.insertOne(row);
    } catch (error) {
      if (!duplicate(error)) throw error;
      const previous = await collection.findOne(key);
      if (!previous || (previous.text !== text && previous.state === 'visible')) {
        throw conflict('This message identifier was already used for different text.');
      }
      sendData(response, messageDto(previous, principal, manage));
      return;
    }
    await publishEvent(community, 'community.message.created', { messageId: row._id });
    sendData(response.status(201), messageDto(row, principal, manage));
  });

  router.patch('/communities/:id/me', async (request, response) => {
    const principal = actor(response);
    const community = await byId(principal, requestId(request.params.id));
    const { read, muted } = validate(
      z.strictObject({ read: z.literal(true).optional(), muted: z.boolean().optional() }),
      request.body,
    );
    const key = {
      institutionId: community.institutionId,
      communityId: community._id,
      userId: principal.userId,
    };
    await (
      await memberships()
    ).updateOne(
      key,
      {
        $setOnInsert: { _id: newId(), ...key },
        ...(read && { $max: { lastReadAt: new Date().toISOString() } }),
        ...(muted !== undefined && { $set: { muted } }),
      },
      { upsert: true },
    );
    sendData(response, { saved: true });
  });

  router.patch('/communities/:id', async (request, response) => {
    const principal = actor(response);
    const group = await byId(principal, requestId(request.params.id));
    assertManage(principal, 'communities.manage', group.serviceId);
    const { mode, reason } = validate(
      z.strictObject({ mode: communityModeSchema, reason: note }),
      request.body,
    );
    const updated = await storage.transaction(async (session) => {
      const record = await (
        await communities()
      ).findOneAndUpdate(
        {
          _id: group._id,
          institutionId: group.institutionId,
        },
        { $set: { mode }, $inc: { version: 1 } },
        { returnDocument: 'after', session },
      );
      if (!record) throw missing();
      await audit.append(
        principal,
        'community.mode',
        group._id,
        ['mode'],
        response.locals.requestId,
        session,
        reason,
      );
      return record;
    });
    await publishEvent(updated, 'community.mode.changed', { mode }, updated.version);
    sendData(response, { mode });
  });

  router.patch('/communities/:id/members/:userId', async (request, response) => {
    const principal = actor(response);
    const group = await byId(principal, requestId(request.params.id));
    assertManage(principal, 'communities.manage', group.serviceId);
    const userId = requestId(request.params.userId);
    const { revoked, reason } = validate(
      z.strictObject({ revoked: z.boolean(), reason: note }),
      request.body,
    );
    const user = await people.find(group.institutionId, userId);
    if (!user || user.status !== 'active') throw missing();
    if (
      user.roles.includes('admin') ||
      userId === principal.userId ||
      (!principal.roles.includes('admin') &&
        user.roles.includes('staff') &&
        user.capabilities.includes('communities.manage'))
    )
      throw forbidden();
    await storage.transaction(async (session) => {
      const key = { institutionId: group.institutionId, communityId: group._id, userId };
      await (
        await memberships()
      ).updateOne(
        key,
        { $setOnInsert: { _id: newId(), ...key }, $set: { revoked } },
        { upsert: true, session },
      );
      await audit.append(
        principal,
        'community.membership',
        group._id,
        ['revoked'],
        response.locals.requestId,
        session,
        reason,
      );
    });
    await publishEvent(group, 'community.membership.changed', {
      userId,
      state: revoked ? 'revoked' : 'restored',
    });
    sendData(response, { revoked });
  });

  router.post('/messages/:id/:action', async (request, response) => {
    const principal = actor(response);
    const id = requestId(request.params.id);
    const action = validate(z.enum(['report', 'moderate']), request.params.action);
    const { reason } = validate(z.strictObject({ reason: note }), request.body);
    if (action === 'report') await throttle('community-report', principal.userId, 10, 300_000);
    const collection = await messages();
    const message = await collection.findOne({ _id: id, institutionId: institutionOf(principal) });
    if (!message) throw missing();
    const group = await byId(principal, message.communityId);
    if (action === 'moderate') assertManage(principal, 'communities.manage', group.serviceId);
    const updated = await storage.transaction(async (session) => {
      const result = await collection.findOneAndUpdate(
        { _id: id, institutionId: group.institutionId },
        {
          $set: action === 'report' ? { reported: true } : { state: 'removed', reported: false },
        },
        { returnDocument: 'after', session },
      );
      if (!result) throw missing();
      await audit.append(
        principal,
        `community.message.${action}`,
        id,
        ['moderation'],
        response.locals.requestId,
        session,
        reason,
      );
      return result;
    });
    if (action === 'moderate')
      await publishEvent(group, 'community.message.deleted', { messageId: id });
    sendData(
      response,
      messageDto(updated, principal, canManage(principal, 'communities.manage', group.serviceId)),
    );
  });

  async function archiveCommunity(
    input: { institutionId: string; serviceId: string },
    session: Transaction,
  ) {
    const { institutionId, serviceId } = input;
    await (
      await communities()
    ).updateOne(
      { institutionId, serviceId, archived: { $ne: true } },
      { $set: { archived: true }, $inc: { version: 1 } },
      { session },
    );
  }

  return {
    router,
    ensureCommunity,
    archiveCommunity,
    canSubscribe,
    initialize: [communities, memberships, messages],
  };
}
