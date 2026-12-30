import type { RequestHandler } from 'express';
import { HttpError } from '../utils/http.js';

export function rateLimit(limit: number, interval: number, by: 'ip' | 'actor'): RequestHandler {
  const buckets = new Map<string, number>();
  let resetAt = 0;
  return (request, response, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      buckets.clear();
      resetAt = now + interval;
    }
    const principal = response.locals.principal;
    const key =
      by === 'actor' && principal
        ? principal.scope.institutionId + ':' + principal.userId
        : request.ip ?? 'unknown';
    const count = buckets.get(key) ?? 0;
    if (count >= limit || (!count && buckets.size >= 10_000)) {
      response.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      throw new HttpError(429, 'RATE_LIMITED', 'Try again shortly.');
    }
    buckets.set(key, count + 1);
    next();
  };
}
