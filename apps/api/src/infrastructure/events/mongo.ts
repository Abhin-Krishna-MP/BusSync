import type { EventEnvelope } from '@busync/contracts';
import type { mongo } from 'mongoose';
import type { Connect } from '../mongo/transport.js';
import type { EventBus } from './index.js';

interface RealtimeRow {
  _id: string;
  event: EventEnvelope;
  expiresAt: Date;
}

export function createMongoEventBus(connect: Connect): EventBus {
  const handlers = new Set<Parameters<EventBus['subscribe']>[0]>();
  let initialized: Promise<mongo.Collection<RealtimeRow>> | undefined;
  let stream: mongo.ChangeStream<RealtimeRow> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let running = false;

  function collection() {
    initialized ??= connect()
      .then(async (connection) => {
        const records = connection.db?.collection<RealtimeRow>('realtimeEvents');
        if (!records) throw new Error('Database is unavailable');
        await records.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        return records;
      })
      .catch((error: unknown) => {
        initialized = undefined;
        throw error;
      });
    return initialized;
  }

  async function watch() {
    if (running) return;
    running = true;
    try {
      const records = await collection();
      if (!handlers.size) return;
      stream = records.watch([{ $match: { operationType: 'insert' } }]);
      for await (const change of stream) {
        if (change.operationType !== 'insert') continue;
        const { event } = change.fullDocument;
        await Promise.allSettled([...handlers].map(async (handler) => handler(event)));
      }
    } catch {
      if (handlers.size) console.warn(JSON.stringify({ event: 'realtime.stream_disconnected' }));
    } finally {
      await stream?.close().catch(() => undefined);
      stream = undefined;
      running = false;
      if (handlers.size) {
        retry = setTimeout(() => {
          retry = undefined;
          void watch();
        }, 2000);
        retry.unref();
      }
    }
  }

  return {
    async publish(event) {
      const records = await collection();
      await records.updateOne(
        { _id: event.eventId },
        {
          $setOnInsert: {
            event,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        },
        { upsert: true },
      );
    },
    subscribe(handler) {
      handlers.add(handler);
      if (!retry) void watch();
      return () => {
        handlers.delete(handler);
        if (handlers.size) return;
        clearTimeout(retry);
        retry = undefined;
        void stream?.close().catch(() => undefined);
      };
    },
  };
}
