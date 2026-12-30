import { API_BASE_PATH } from '@busync/contracts';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { ApiConfig } from './config/env.js';
import { webCors } from './middleware/cors.js';
import { handleError, notFound } from './middleware/errors.js';
import { requestContext } from './middleware/request-context.js';
import { healthRouter } from './modules/health/index.js';
import { HttpError } from './utils/http.js';

import type { createRuntime } from './workflows/runtime.js';

interface AppOptions {
  config: ApiConfig;
  runtime?: ReturnType<typeof createRuntime>;
  checkDatabase: () => Promise<void>;
}

export function createApp(options?: AppOptions, app: Express = express()) {
  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(helmet());

  if (options) {
    app.use(webCors(options.config.WEB_ALLOWED_ORIGINS));
    app.use(API_BASE_PATH, express.json({ limit: '64kb' }));
    const runtime = options.runtime;
    if (runtime?.people) {
      app.use(API_BASE_PATH, runtime.people.publicRouter, runtime.people.protectedRouter);
    }
    if (runtime) app.use(API_BASE_PATH, runtime.router);
    app.use(API_BASE_PATH, healthRouter(options.checkDatabase));
    app.use(notFound);
  } else {
    app.use(() => {
      throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'The API is temporarily unavailable.');
    });
  }
  app.use(handleError);
  return app;
}
