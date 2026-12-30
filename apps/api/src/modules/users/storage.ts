import { Types, type Connection, type mongo } from 'mongoose';
import type { Request, Response } from 'express';
import { entityIdSchema, type Principal } from '@busync/contracts';
import { HttpError, sendData } from '../../utils/http.js';

export interface Row {
  _id: string;
}
export interface TenantRow extends Row {
  institutionId: string;
}
export type Transaction = mongo.ClientSession;
export type Index = mongo.IndexDescription;
export type Filter<T> = mongo.Filter<T>;

export const newId = () => new Types.ObjectId().toHexString();
export const missing = () => new HttpError(404, 'NOT_FOUND', 'The requested record was not found.');
export const forbidden = () =>
  new HttpError(403, 'FORBIDDEN', 'You do not have access to this operation.');
export const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
export const unavailable = (message: string) =>
  new HttpError(503, 'DEPENDENCY_UNAVAILABLE', message);

export function duplicate(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 11000;
}

export function publicRow<T extends Row>(row: T) {
  const { _id, ...fields } = row;
  return { id: _id, ...fields };
}

export function requestId(value: unknown) {
  const parsed = entityIdSchema.safeParse(value);
  if (!parsed.success) throw missing();
  return parsed.data;
}

export function actor(response: Response): Principal {
  const principal = response.locals.principal;
  if (!principal) throw forbidden();
  return principal;
}

export function pageQuery(request: Request) {
  const { cursor, limit } = request.query;
  const count = limit === undefined ? 30 : Number(limit);
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 100 ||
    (cursor !== undefined && !entityIdSchema.safeParse(cursor).success)
  ) {
    throw new HttpError(400, 'INVALID_PAGE', 'Choose a valid page cursor and limit (1–100).');
  }
  return { cursor: typeof cursor === 'string' ? cursor : undefined, limit: count };
}

export function sendPage<T extends Row, U>(
  response: Response,
  rows: T[],
  limit: number,
  map: (row: T) => U,
) {
  sendData(response, rows.slice(0, limit).map(map), {
    nextCursor: rows.length > limit ? rows[limit - 1]?._id : null,
  });
}

export function createStorage(connect: () => Promise<Connection>) {
  function collection<T extends Row>(name: string, indexes: Index[] = []) {
    let initialized: Promise<mongo.Collection<T>> | undefined;
    return () => {
      initialized ??= connect()
        .then(async (connection) => {
          if (!connection.db) throw unavailable('The data store is unavailable.');
          const records = connection.db.collection<T>(name);
          if (indexes.length) await records.createIndexes(indexes);
          return records;
        })
        .catch((error: unknown) => {
          initialized = undefined;
          throw error;
        });
      return initialized;
    };
  }

  async function transaction<T>(work: (session: Transaction) => Promise<T>) {
    const connection = await connect();
    const client = connection.getClient();
    const run = () => client.withSession((session) => session.withTransaction(() => work(session)));
    try {
      return await run();
    } catch (error) {
      // Two first writes to the same guard can race before an indexed guard exists.
      if (duplicate(error) && error instanceof Error && error.message.includes('assignmentGuards'))
        return run();
      throw error;
    }
  }

  return { collection, transaction };
}

export type Storage = ReturnType<typeof createStorage>;

export function institutionOf(principal: Principal) {
  return principal.scope.institutionId;
}

export function canManage(principal: Principal, capability: string, serviceId?: string) {
  return (
    principal.roles.includes('admin') ||
    (principal.roles.includes('staff') &&
      principal.scope.capabilities.includes(capability) &&
      (!serviceId || principal.scope.serviceIds.includes(serviceId)))
  );
}

export function assertManage(principal: Principal, capability: string, serviceId?: string) {
  if (!canManage(principal, capability, serviceId)) throw forbidden();
}

export function scopeFilter(principal: Principal) {
  return principal.roles.includes('admin')
    ? {}
    : { serviceId: { $in: principal.scope.serviceIds } };
}

export function localDate(at = new Date(), timeZone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
