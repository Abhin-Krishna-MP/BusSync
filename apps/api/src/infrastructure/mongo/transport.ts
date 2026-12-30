import { randomBytes } from 'node:crypto';
import type { Connection } from 'mongoose';
import type { Collections } from '../../workflows/transport-types.js';

export type Connect = () => Promise<Connection>;

export const newId = () => randomBytes(12).toString('hex');

export function transportDatabase(connection: Connection) {
  const db = connection.db;
  if (!db) throw new Error('MongoDB unavailable');
  return <K extends keyof Collections>(key: K) => db.collection<Collections[K]>(key);
}

export function transportMongo(connect: Connect) {
  let indexes: Promise<void> | undefined;
  async function open() {
    const connection = await connect();
    const collection = transportDatabase(connection);
    indexes ??= Promise.all([
      collection('vehicles').createIndex({ institutionId: 1, registration: 1 }, { unique: true }),
      collection('services').createIndex({ institutionId: 1, code: 1 }, { unique: true }),
      collection('routeVersions').createIndex(
        { institutionId: 1, serviceId: 1, direction: 1, effectiveFrom: -1 },
        { unique: true, partialFilterExpression: { published: true } },
      ),
      collection('calendarExceptions').createIndex(
        { institutionId: 1, scheduleId: 1, date: 1 },
        { unique: true },
      ),
      collection('trips').createIndex(
        { institutionId: 1, scheduleId: 1, date: 1 },
        { unique: true },
      ),
      collection('trips').createIndex({ institutionId: 1, date: 1, serviceId: 1, _id: 1 }),
      collection('locationSamples').createIndex({ institutionId: 1, tripId: 1, capturedAt: -1 }),
      collection('locationSamples').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      collection('latestLocations').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      collection('idempotencyKeys').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      collection('outbox').createIndex({ deliveredAt: 1, availableAt: 1 }),
      collection('outbox').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ])
      .then(() => undefined)
      .catch((error: unknown) => {
        indexes = undefined;
        throw error;
      });
    await indexes;
    return { connection, collection };
  }
  return { open };
}
export type TransportMongo = ReturnType<typeof transportMongo>;
