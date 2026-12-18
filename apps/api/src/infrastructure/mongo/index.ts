import mongoose, { type Connection } from 'mongoose';
import type { ApiConfig } from '../../config/env.js';

export function createMongo(config: ApiConfig) {
  let active: Connection | undefined;
  let pending: Promise<Connection> | undefined;

  let closing: Promise<void> | undefined;

  function connect(): Promise<Connection> {
    if (closing) return Promise.reject(new Error('MongoDB connection manager is closing'));
    if (pending) return pending;
    if (active) return Promise.resolve(active);

    const connection = mongoose.createConnection();
    connection.on('error', () => {
      console.warn(JSON.stringify({ event: 'mongo.connection_error' }));
    });
    pending = connection
      .openUri(config.MONGODB_URI, {
        bufferCommands: false,
        maxPoolSize: config.MONGODB_MAX_POOL_SIZE,
        serverSelectionTimeoutMS: config.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      })
      .then(() => {
        active = connection;
        return connection;
      })
      .catch(async (error: unknown) => {
        await connection.destroy();
        throw error;
      })
      .finally(() => {
        pending = undefined;
      });

    return pending;
  }

  async function ping() {
    const connection = await connect();
    if (!connection.db) throw new Error('MongoDB connection is unavailable');
    await connection.db.command(
      { ping: 1 },
      { timeoutMS: config.MONGODB_SERVER_SELECTION_TIMEOUT_MS },
    );
  }

  function close() {
    closing ??= (async () => {
      if (pending) await pending.catch(() => undefined);
      await active?.destroy();
      active = undefined;
    })();
    return closing;
  }

  return { connect, ping, close };
}
