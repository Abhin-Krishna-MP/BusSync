import { z } from 'zod';

const originSchema = z.url({ protocol: /^https?$/ }).transform((value, context) => {
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    context.addIssue({ code: 'custom', message: 'Expected a bare HTTP origin' });
    return z.NEVER;
  }
  return url.origin;
});

const firebaseAccount = z.object({
  type: z.literal('service_account'),
  client_email: z.email(),
  private_key: z.string().startsWith('-----BEGIN PRIVATE KEY-----'),
});
const optionalText = (value: unknown) => (value === '' ? undefined : value);
const firebaseCredentials = z.preprocess((value) => {
  if (typeof value !== 'string' || !value) return optionalText(value);
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}, firebaseAccount.optional());

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_HOST: z.string().min(1).default('127.0.0.1'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/\S+$/),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
    MONGODB_MAX_POOL_SIZE: z.coerce.number().int().positive().default(5),
    WEB_ALLOWED_ORIGINS: z
      .string()
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(originSchema))
      .optional(),
    BUSYNC_MFA_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-fA-F0-9]{64}$/)
        .optional(),
    ),
    FIREBASE_PROJECT_ID: z.preprocess(
      optionalText,
      z
        .string()
        .regex(/^[a-z][a-z0-9-]{5,62}$/)
        .optional(),
    ),
    FIREBASE_SERVICE_ACCOUNT_JSON: firebaseCredentials,
    EVENT_ADAPTER: z.enum(['disabled', 'memory', 'mongo']).default('disabled'),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV === 'production' && config.EVENT_ADAPTER === 'memory') {
      context.addIssue({
        code: 'custom',
        path: ['EVENT_ADAPTER'],
        message: 'Memory adapter is limited to development and testing',
      });
    }
  })
  .transform((config) => ({
    ...config,
    WEB_ALLOWED_ORIGINS:
      config.WEB_ALLOWED_ORIGINS ??
      (config.NODE_ENV === 'production' ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173']),
  }));

export class ConfigurationError extends Error {
  constructor(readonly variables: readonly string[]) {
    super('Invalid API environment configuration');
    this.name = 'ConfigurationError';
  }
}

export type ApiConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigurationError([
      ...new Set(result.error.issues.map((issue) => String(issue.path[0]))),
    ]);
  }
  return result.data;
}
