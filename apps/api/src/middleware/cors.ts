import cors from 'cors';
import { HttpError } from '../utils/http.js';

export function webCors(origins: readonly string[]) {
  const allowed = new Set(origins);
  return cors({
    origin(origin, callback) {
      if (origin === undefined || allowed.has(origin)) {
        callback(null, origin !== undefined);
        return;
      }
      callback(new HttpError(403, 'ORIGIN_DENIED', 'This web origin is not allowed.'));
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-Id'],
  });
}
