import { createRuntime } from './src/workflows/runtime.js';
import express from 'express';
import { createApp } from './src/app.js';
import { ConfigurationError, loadConfig } from './src/config/env.js';
import { createMongo } from './src/infrastructure/mongo/index.js';

const app = express();

try {
  const config = loadConfig();
  const mongo = createMongo(config);
  const runtime = createRuntime(config, mongo.connect);
  createApp({ config, checkDatabase: mongo.ping, runtime }, app);
} catch (error) {
  if (!(error instanceof ConfigurationError)) throw error;
  console.error(JSON.stringify({ event: 'api.invalid_config', variables: error.variables }));
  createApp(undefined, app);
}

export default app;
