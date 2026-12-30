import { Router } from 'express';
import type { Principal } from '@busync/contracts';
import {
  actor,
  forbidden,
  institutionOf,
  newId,
  pageQuery,
  publicRow,
  sendPage,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';

interface AuditRow extends TenantRow {
  actorId: string;
  action: string;
  targetId: string;
  changedFields: string[];
  timestamp: string;
  requestId: string;
  reason?: string;
}

export function createAudit(storage: Storage) {
  const logs = storage.collection<AuditRow>('auditLogs', [{ key: { institutionId: 1, _id: -1 } }]);

  async function append(
    principal: Principal,
    action: string,
    targetId: string,
    changedFields: string[],
    requestId: string,
    session?: Transaction,
    reason?: string,
  ) {
    await (
      await logs()
    ).insertOne(
      {
        _id: newId(),
        institutionId: institutionOf(principal),
        actorId: principal.userId,
        action,
        targetId,
        changedFields,
        timestamp: new Date().toISOString(),
        requestId,
        ...(reason && { reason }),
      },
      { session },
    );
  }

  const router = Router();
  router.get('/audit-logs', async (request, response) => {
    const principal = actor(response);
    if (!principal.roles.includes('admin')) throw forbidden();
    const { cursor, limit } = pageQuery(request);
    const rows = await (
      await logs()
    )
      .find({
        institutionId: institutionOf(principal),
        ...(cursor && { _id: { $lt: cursor } }),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray();
    sendPage(response, rows, limit, (row) => {
      const { id, ...fields } = publicRow(row);
      return {
        id,
        actorId: fields.actorId,
        action: fields.action,
        targetId: fields.targetId,
        changedFields: fields.changedFields,
        timestamp: fields.timestamp,
        requestId: fields.requestId,
        reason: fields.reason,
      };
    });
  });

  return { append, router, initialize: logs };
}

export type Audit = ReturnType<typeof createAudit>;
