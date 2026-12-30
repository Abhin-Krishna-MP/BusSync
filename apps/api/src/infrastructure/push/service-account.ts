import { createPrivateKey, sign } from 'node:crypto';
import { z } from 'zod';
import { createFcmSender } from './index.js';

const accountSchema = z.object({
  type: z.literal('service_account'),
  project_id: z.string().regex(/^[a-z][a-z0-9-]{4,29}$/),
  client_email: z.email(),
  private_key: z.string().min(1),
  private_key_id: z.string().min(1).optional(),
});
const tokenSchema = z.object({
  token_type: z.string().regex(/^Bearer$/i),
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});
const endpoint = 'https://oauth2.googleapis.com/token';
const scope = 'https://www.googleapis.com/auth/firebase.messaging';

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** Compose the FCM adapter with a server-only Google service account. */
export function createServiceAccountFcmSender(options: {
  credentials: unknown;
  projectId?: string;
  webOrigin?: string;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const parsed = accountSchema.safeParse(options.credentials);
  if (!parsed.success) throw new Error('Firebase service account configuration is invalid.');
  const account = parsed.data;
  const key = createPrivateKey(account.private_key);
  if (key.asymmetricKeyType !== 'rsa')
    throw new Error('Firebase service accounts require an RSA key.');
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let cached: { token: string; expiresAt: number } | undefined;
  let pending: Promise<string> | undefined;

  async function exchange() {
    const issued = Math.floor(now() / 1000);
    const header = encode({
      alg: 'RS256',
      typ: 'JWT',
      ...(account.private_key_id && { kid: account.private_key_id }),
    });
    const claim = encode({
      iss: account.client_email,
      scope,
      aud: endpoint,
      iat: issued,
      exp: issued + 300,
    });
    const unsigned = `${header}.${claim}`;
    const signature = sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url');
    const response = await fetcher(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
    });
    if (!response.ok) throw new Error('Google rejected the Firebase access token request.');
    const token = tokenSchema.safeParse(await response.json().catch(() => undefined));
    if (!token.success)
      throw new Error('Google returned an invalid Firebase access token response.');
    cached = { token: token.data.access_token, expiresAt: now() + token.data.expires_in * 1000 };
    return cached.token;
  }

  async function accessToken() {
    if (cached && cached.expiresAt - now() > 60_000) return cached.token;
    pending ??= exchange().finally(() => {
      pending = undefined;
    });
    return pending;
  }

  return createFcmSender({
    projectId: options.projectId ?? account.project_id,
    webOrigin: options.webOrigin,
    accessToken,
    fetch: fetcher,
    invalidateToken: (token) => {
      if (cached?.token === token) cached = undefined;
    },
  });
}
