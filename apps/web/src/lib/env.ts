import { API_BASE_PATH } from '@busync/contracts';
import { z } from 'zod';

const httpUrl = z.url({ protocol: /^https?$/ });
const socketUrl = z.url({ protocol: /^(https?|wss?)$/ });
const blankToUndefined = (value: unknown) => (value === '' ? undefined : value);

const apiUrl = httpUrl.refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
});

const configSchema = z.object({
  VITE_API_URL: z.preprocess(blankToUndefined, apiUrl.optional()),
  VITE_WS_URL: z.preprocess(blankToUndefined, socketUrl.optional()),
  VITE_MAP_STYLE_URL: z.preprocess(blankToUndefined, httpUrl.optional()),
});

export function loadPublicConfig(env: ImportMetaEnv = import.meta.env) {
  const config = configSchema.safeParse({
    VITE_API_URL: env.VITE_API_URL,
    VITE_WS_URL: env.VITE_WS_URL,
    VITE_MAP_STYLE_URL: env.VITE_MAP_STYLE_URL,
  });

  if (!config.success) {
    const keys = config.error.issues.map((issue) => issue.path[0]).join(', ');
    throw new Error(`Invalid public web configuration: ${keys}`);
  }

  return { ...config.data, VITE_API_URL: config.data.VITE_API_URL ?? API_BASE_PATH };
}
