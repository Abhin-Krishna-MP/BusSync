import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

declare module 'express-serve-static-core' {
  interface Locals {
    requestId: string;
  }
}

export const requestContext: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  const start = performance.now();
  response.locals.requestId = requestId;
  response.setHeader('X-Request-Id', requestId);
  response.setHeader('Cache-Control', 'no-store');

  function log(outcome: 'finished' | 'aborted') {
    console.info(
      JSON.stringify({
        event: 'http.request',
        requestId,
        method: request.method,
        status: response.headersSent ? response.statusCode : undefined,
        durationMs: Math.round(performance.now() - start),
        outcome,
      }),
    );
  }

  response.once('finish', () => log('finished'));
  response.once('close', () => {
    if (!response.writableFinished) log('aborted');
  });
  next();
};
