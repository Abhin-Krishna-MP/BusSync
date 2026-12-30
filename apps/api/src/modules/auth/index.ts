import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { API_BASE_PATH, emailSchema, passwordSchema, type UserSession } from '@busync/contracts';
import { validate } from '../../middleware/validate.js';
import type { IdentityVerifier } from '../../middleware/auth/index.js';
import { HttpError, sendData } from '../../utils/http.js';
import type { Audit } from '../audit/index.js';
import {
  actor,
  duplicate,
  missing,
  newId,
  type Row,
  type Storage,
  type TenantRow,
  type Transaction,
} from '../users/storage.js';
import { toPrincipal, userProfile, type Users, type UserRow } from '../users/index.js';
import {
  decryptSecret,
  digest,
  encodeBase32,
  encryptSecret,
  hashPassword,
  matchingCounter,
  token,
  verifyPassword,
} from './secrets.js';

const accessDuration = 10 * 60_000;
const refreshDuration = 14 * 86_400_000;
const challengeDuration = 5 * 60_000;
const cookieName = 'busync_refresh';
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const clientSchema = z.enum(['web', 'native']).default('web');

interface Session extends TenantRow {
  userId: string;
  tokenVersion: number;
  accessHash: string;
  refreshHash: string;
  accessExpires: Date;
  expiresAt: Date;
  client: 'web' | 'native';
}

interface Challenge extends TenantRow {
  userId: string;
  tokenVersion: number;
  secret: string;
  enrollment: boolean;
  client: Session['client'];
  expiresAt: Date;
}

function denied() {
  return new HttpError(
    401,
    'SIGN_IN_FAILED',
    'The credentials or verification code could not be accepted.',
  );
}

export function createIdentity(
  storage: Storage,
  people: Users,
  audit: Audit,
  {
    key,
    secureCookies,
    now = () => new Date(),
  }: { key: Buffer; secureCookies: boolean; now?: () => Date },
) {
  if (key.length !== 32) throw new Error('Identity requires a 32-byte MFA encryption key.');
  const sessions = storage.collection<Session>('sessions', [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    { key: { accessHash: 1 }, unique: true },
    { key: { refreshHash: 1 }, unique: true },
    { key: { institutionId: 1, userId: 1 } },
  ]);
  const challenges = storage.collection<Challenge>('identityChallenges', [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
  const attempts = storage.collection<Row & { count: number; expiresAt: Date }>(
    'identityAttempts',
    [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }],
  );

  async function throttle(namespace: string, identifier: string, ceiling: number, window: number) {
    const current = now().getTime();
    const bucket = Math.floor(current / window);
    const id = digest(`${namespace}:${identifier}:${bucket}`);
    const records = await attempts();
    const filter = { _id: id };
    const options = { returnDocument: 'after' as const };
    const increment = {
      $inc: { count: 1 },
      $setOnInsert: { expiresAt: new Date((bucket + 1) * window) },
    };
    const result = await records
      .findOneAndUpdate(filter, increment, { ...options, upsert: true })
      .catch((error: unknown) => {
        if (!duplicate(error)) throw error;
        return records.findOneAndUpdate(filter, increment, options);
      });
    if (!result || result.count > ceiling) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Please try again shortly.');
    }
  }

  async function sessionUser(session: Session | null, transaction?: Transaction) {
    if (!session) return null;
    const user = await people.find(session.institutionId, session.userId, transaction);
    return user?.status === 'active' && user.tokenVersion === session.tokenVersion ? user : null;
  }

  async function credentials(value: string) {
    if (!tokenSchema.safeParse(value).success) return null;
    const time = now();
    const session = await (
      await sessions()
    ).findOne({
      accessHash: digest(value),
      accessExpires: { $gt: time },
      expiresAt: { $gt: time },
    });
    const user = await sessionUser(session);
    return user && session ? { user, sessionId: session._id } : null;
  }

  const verifier: IdentityVerifier = {
    async verifyAccessToken(value) {
      const result = await credentials(value);
      return result ? toPrincipal(result.user) : null;
    },
    async verifyCredentials(value) {
      const result = await credentials(value);
      return result ? { principal: toPrincipal(result.user), sessionId: result.sessionId } : null;
    },
  };

  function makeTokens() {
    const accessToken = token();
    const refreshToken = token();
    const current = now().getTime();
    return {
      accessToken,
      refreshToken,
      fields: {
        accessHash: digest(accessToken),
        refreshHash: digest(refreshToken),
        accessExpires: new Date(current + accessDuration),
        expiresAt: new Date(current + refreshDuration),
      },
    };
  }

  async function startSession(user: UserRow, client: Session['client'], transaction?: Transaction) {
    const tokens = makeTokens();
    await (
      await sessions()
    ).insertOne(
      {
        _id: newId(),
        userId: user._id,
        institutionId: user.institutionId,
        tokenVersion: user.tokenVersion,
        client,
        ...tokens.fields,
      },
      { session: transaction },
    );
    return tokens;
  }

  const cookieOptions = {
    secure: secureCookies,
    httpOnly: true,
    sameSite: 'strict' as const,
    path: `${API_BASE_PATH}/auth`,
  };

  function respond(
    response: Response,
    user: UserRow,
    client: Session['client'],
    tokens: ReturnType<typeof makeTokens>,
  ) {
    if (client === 'web')
      response.cookie(cookieName, tokens.refreshToken, {
        ...cookieOptions,
        maxAge: refreshDuration,
      });
    sendData<UserSession>(response, {
      accessToken: tokens.accessToken,
      expiresAt: tokens.fields.accessExpires.toISOString(),
      principal: toPrincipal(user),
      profile: userProfile(user),
      ...(client === 'native' && { refreshToken: tokens.refreshToken }),
    });
  }

  function requestRefresh(request: Request) {
    const body = validate(z.strictObject({ refreshToken: tokenSchema.optional() }), request.body);
    if (body.refreshToken) return { value: body.refreshToken, client: 'native' as const };
    const cookie = request.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`));
    const parsed = tokenSchema.safeParse(cookie?.slice(cookieName.length + 1));
    return { value: parsed.success ? parsed.data : null, client: 'web' as const };
  }

  const router = Router();
  router.use('/auth', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/auth/login', async (request, response) => {
    const { email, password, client } = validate(
      z.strictObject({
        email: emailSchema,
        password: z.string().min(1).max(128),
        client: clientSchema,
      }),
      request.body,
    );
    await throttle('login-network', request.ip ?? 'unknown', 60, 60_000);
    await throttle('login-account', email, 8, 5 * 60_000);
    const account = await (await people.users()).findOne({ email });
    if (!(await verifyPassword(password, account?.passwordHash)) || account?.status !== 'active')
      throw denied();
    if (!account.roles.includes('admin')) {
      respond(response, account, client, await startSession(account, client));
      return;
    }
    const secret = account.mfaSecret ? undefined : randomBytes(20);
    const challenge = token();
    await (
      await challenges()
    ).insertOne({
      _id: digest(challenge),
      userId: account._id,
      institutionId: account.institutionId,
      tokenVersion: account.tokenVersion,
      enrollment: secret !== undefined,
      client,
      secret: account.mfaSecret ?? encryptSecret(secret as Buffer, key, account._id),
      expiresAt: new Date(now().getTime() + challengeDuration),
    });
    const setupSecret = secret && encodeBase32(secret);
    sendData(response, {
      challenge,
      ...(setupSecret && {
        setupSecret,
        setupUri: `otpauth://totp/Busync:${encodeURIComponent(
          email,
        )}?secret=${setupSecret}&issuer=Busync`,
      }),
    });
  });

  router.post('/auth/mfa', async (request, response) => {
    const { challenge, code } = validate(
      z.strictObject({ challenge: tokenSchema, code: z.string().regex(/^\d{6}$/) }),
      request.body,
    );
    await throttle('mfa-network', request.ip ?? 'unknown', 60, 60_000);
    const collection = await challenges();
    const id = digest(challenge);
    const entry = await collection.findOne({ _id: id, expiresAt: { $gt: now() } });
    if (!entry) throw denied();
    await throttle('mfa-account', entry.userId, 8, challengeDuration);
    const step = matchingCounter(decryptSecret(entry.secret, key, entry.userId), code, now());
    if (step === undefined) throw denied();
    const result = await storage.transaction(async (session) => {
      const consumed = await collection.deleteOne(
        { _id: id, expiresAt: { $gt: now() } },
        { session },
      );
      if (!consumed.deletedCount) throw denied();
      const updated = await (
        await people.users()
      ).findOneAndUpdate(
        {
          _id: entry.userId,
          institutionId: entry.institutionId,
          status: 'active',
          roles: 'admin',
          tokenVersion: entry.tokenVersion,
          mfaSecret: entry.enrollment ? { $exists: false } : entry.secret,
          $or: [{ lastMfaStep: { $exists: false } }, { lastMfaStep: { $lt: step } }],
        },
        { $set: { mfaSecret: entry.secret, lastMfaStep: step } },
        { returnDocument: 'after', session },
      );
      if (!updated) throw denied();
      if (entry.enrollment) {
        await audit.append(
          toPrincipal(updated),
          'auth.mfa_enrolled',
          updated._id,
          ['mfa'],
          response.locals.requestId,
          session,
        );
      }
      return { account: updated, tokens: await startSession(updated, entry.client, session) };
    });
    respond(response, result.account, entry.client, result.tokens);
  });

  router.post(['/auth/invitations/accept', '/auth/password/reset'], async (request, response) => {
    const { code, password } = validate(
      z.strictObject({ code: tokenSchema, password: passwordSchema }),
      request.body,
    );
    await throttle('activation-network', request.ip ?? 'unknown', 20, 60_000);
    const isReset = request.path.endsWith('/reset');
    const filter = {
      'setup.hash': digest(code),
      'setup.expiresAt': { $gt: now() },
      'setup.kind': isReset ? 'reset' : 'invite',
      status: isReset ? ('active' as const) : ('invited' as const),
    };
    const records = await people.users();
    if (!(await records.findOne(filter, { projection: { _id: 1 } }))) throw denied();
    const passwordHash = await hashPassword(password);
    await storage.transaction(async (session) => {
      const updated = await records.findOneAndUpdate(
        filter,
        {
          $set: { passwordHash, status: 'active' },
          $unset: { setup: '' },
          $inc: { tokenVersion: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!updated) throw denied();
      await audit.append(
        toPrincipal(updated),
        isReset ? 'auth.password_reset' : 'auth.invitation_accepted',
        updated._id,
        ['credentials'],
        response.locals.requestId,
        session,
      );
    });
    sendData(response, { accepted: true });
  });

  router.post('/auth/refresh', async (request, response) => {
    const { value, client } = requestRefresh(request);
    if (!value) throw denied();
    const records = await sessions();
    const filter = { refreshHash: digest(value), client, expiresAt: { $gt: now() } };
    const existing = await records.findOne(filter);
    const user = await sessionUser(existing);
    if (!user || !existing) throw denied();
    const tokens = makeTokens();
    const result = await records.updateOne(
      { _id: existing._id, ...filter },
      { $set: tokens.fields },
    );
    if (!result.modifiedCount) throw denied();
    respond(response, user, client, tokens);
  });

  function logoutRouter(revokeDevices: (sessionId: string, session: Transaction) => Promise<void>) {
    const routes = Router();
    routes.post('/auth/logout', async (request, response) => {
      const { value, client } = requestRefresh(request);
      const access = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.get('Authorization') ?? '')?.[1];
      if (value || access) {
        await storage.transaction(async (session) => {
          const existing = await (
            await sessions()
          ).findOneAndDelete(
            {
              client,
              $or: [
                ...(value ? [{ refreshHash: digest(value) }] : []),
                ...(access ? [{ accessHash: digest(access), accessExpires: { $gt: now() } }] : []),
              ],
            },
            { session },
          );
          if (existing) await revokeDevices(existing._id, session);
        });
      }
      response.clearCookie(cookieName, cookieOptions);
      sendData(response, { signedOut: true });
    });
    return routes;
  }

  const meRouter = Router();
  meRouter.get('/me', async (_request, response) => {
    const principal = actor(response);
    const user = await people.find(principal.scope.institutionId, principal.userId);
    if (!user) throw missing();
    sendData(response, { principal, profile: userProfile(user) });
  });

  return {
    router,
    meRouter,
    logoutRouter,
    verifier,
    sessions,
    initialize: [sessions, challenges, attempts],
    throttle,
  };
}
