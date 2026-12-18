import { once } from 'node:events';
import { createApp } from './app.js';
import { ConfigurationError, loadConfig } from './config/env.js';
import { createMongo } from './infrastructure/mongo/index.js';

async function start() {
  const config = loadConfig();
  const mongo = createMongo(config);
  const app = createApp({ config, checkDatabase: mongo.ping });
  const server = app.listen(config.API_PORT, config.API_HOST);
  await once(server, 'listening');
  console.info(
    JSON.stringify({ event: 'api.listening', host: config.API_HOST, port: config.API_PORT }),
  );

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => {
      console.error(JSON.stringify({ event: 'api.shutdown_timeout' }));
      process.exit(1);
    }, 10_000);
    deadline.unref();
    server.close(async (error) => {
      try {
        await mongo.close();
        if (error) throw error;
        console.info(JSON.stringify({ event: 'api.stopped' }));
      } catch {
        process.exitCode = 1;
        console.error(JSON.stringify({ event: 'api.shutdown_failed' }));
      } finally {
        clearTimeout(deadline);
      }
    });
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

start().catch((error: unknown) => {
  if (error instanceof ConfigurationError) {
    console.error(JSON.stringify({ event: 'api.invalid_config', variables: error.variables }));
  } else {
    console.error(
      JSON.stringify({ event: 'api.start_failed', message: 'Check the API host and port.' }),
    );
  }
  process.exitCode = 1;
});
