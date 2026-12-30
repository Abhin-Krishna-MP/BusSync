import { z } from 'zod';

export type PushResult = 'accepted' | 'invalid' | 'retry' | 'failed';
export interface PushSender {
  send(
    device: { token: string; platform: 'web' | 'android' },
    notice: { title: string; href: string },
  ): Promise<PushResult>;
}

export function createFcmSender(options: {
  projectId: string;
  webOrigin?: string;
  accessToken: () => Promise<string>;
  fetch?: typeof fetch;
}): PushSender {
  const fetcher = options.fetch ?? fetch;
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
    options.projectId,
  )}/messages:send`;
  const errorSchema = z.object({
    error: z.object({
      details: z.array(z.object({ errorCode: z.string().optional() })).optional(),
    }),
  });
  return {
    async send(device, notice) {
      try {
        const bearer = await options.accessToken();
        const response = await fetcher(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: device.token,
              notification: { title: notice.title, body: 'Open Busync to view the update.' },
              data: { href: notice.href },
              ...(device.platform === 'web' &&
                options.webOrigin && {
                  webpush: { fcm_options: { link: new URL(notice.href, options.webOrigin).href } },
                }),
            },
          }),
        });
        if (response.ok) return 'accepted';
        const parsed = errorSchema.safeParse(await response.json().catch(() => null));
        if (
          parsed.success &&
          parsed.data.error.details?.some(({ errorCode }) => errorCode === 'UNREGISTERED')
        ) {
          return 'invalid';
        }
        return response.status === 429 || response.status >= 500 || response.status === 401
          ? 'retry'
          : 'failed';
      } catch {
        return 'retry';
      }
    },
  };
}
