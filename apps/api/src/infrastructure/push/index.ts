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
  invalidateToken?: (token: string) => void;
  fetch?: typeof fetch;
}): PushSender {
  const fetcher = options.fetch ?? fetch;
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
    options.projectId,
  )}/messages:send`;
  const webOrigin = options.webOrigin ? new URL(options.webOrigin) : undefined;
  if (webOrigin && (webOrigin.protocol !== 'https:' || webOrigin.username || webOrigin.password)) {
    throw new Error('FCM web links require a trusted HTTPS origin.');
  }
  const errorSchema = z.object({
    error: z.object({
      details: z.array(z.object({ errorCode: z.string().optional() })).optional(),
    }),
  });
  return {
    async send(device, notice) {
      try {
        const bearer = await options.accessToken();
        const link = webOrigin && new URL(notice.href, webOrigin);
        const webLink = link && link.origin === webOrigin?.origin ? link.href : undefined;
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
                webLink && {
                  webpush: { fcm_options: { link: webLink } },
                }),
            },
          }),
        });
        if (response.ok) return 'accepted';
        if (response.status === 401) options.invalidateToken?.(bearer);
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
