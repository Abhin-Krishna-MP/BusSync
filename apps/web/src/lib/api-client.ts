import {
  API_BASE_PATH,
  apiErrorSchema,
  apiResponseSchema,
  type ApiResponse,
} from '@busync/contracts';
import type { z } from 'zod';
import { loadPublicConfig } from './env';

export class ApiClientError extends Error {
  constructor(message: string, readonly status: number, readonly requestId?: string) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export async function apiRequest<T extends z.ZodType>(
  path: `/${string}`,
  responseSchema: T,
  init: RequestInit = {},
) {
  const { VITE_API_URL } = loadPublicConfig();
  const apiBase = VITE_API_URL ?? API_BASE_PATH;
  const base = new URL(`${apiBase.replace(/\/+$/, '')}/`, window.location.origin);
  const url = new URL(`.${path}`, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    throw new Error('API paths must stay within the configured API base.');
  }

  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  const response = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const result = apiErrorSchema.safeParse(payload);
    throw new ApiClientError(
      result.success
        ? result.data.error.message
        : response.status === 404 || response.status >= 500
        ? 'The Busync API is unavailable. Check the server connection and try again.'
        : 'The request could not be completed.',
      response.status,
      result.success
        ? result.data.error.requestId
        : response.headers.get('X-Request-Id') ?? undefined,
    );
  }

  const result = apiResponseSchema(responseSchema).safeParse(payload);
  if (!result.success) {
    throw new ApiClientError('The API returned an unexpected response.', response.status);
  }
  return result.data as ApiResponse<z.output<T>>;
}
