import type { Principal } from '@busync/contracts';
import type { Request, RequestHandler } from 'express';
import { HttpError } from '../../utils/http.js';

export type PermissionCheck = (
  principal: Principal,
  request: Request,
) => boolean | Promise<boolean>;

export function authorize(check?: PermissionCheck): RequestHandler {
  return async (request, response, next) => {
    const principal = response.locals.principal;
    if (!principal) {
      response.set('WWW-Authenticate', 'Bearer');
      throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication is required.');
    }
    if (!check || (await check(principal, request)) !== true) {
      throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this resource.');
    }
    next();
  };
}

/** Scope a transport resource using B's current authorization and assignment resolver. */
export function forService(resolve: (principal: Principal, serviceId: string) => Promise<boolean>) {
  return authorize(
    async (principal, request) =>
      typeof request.params.serviceId === 'string' && resolve(principal, request.params.serviceId),
  );
}
