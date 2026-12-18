import { principalSchema, type Principal } from '@busync/contracts';
import type { RequestHandler } from 'express';
import { HttpError } from '../../utils/http.js';

export interface IdentityVerifier {
  /** Verify credentials, account state, session validity and current scopes on the server. */
  verifyAccessToken(token: string): Promise<Principal | null>;
}

declare module 'express-serve-static-core' {
  interface Locals {
    principal?: Principal;
  }
}

export function authenticate(verifier?: IdentityVerifier): RequestHandler {
  return async (request, response, next) => {
    const token = /^Bearer ([^\s,]+)$/i.exec(request.get('Authorization') ?? '')?.[1];
    const verified = verifier && token ? await verifier.verifyAccessToken(token) : null;
    const result = principalSchema.safeParse(verified);
    if (!result.success) {
      response.set('WWW-Authenticate', 'Bearer');
      throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication is required.');
    }
    response.locals.principal = result.data;
    next();
  };
}
