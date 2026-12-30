import { z } from 'zod';
import { Feedback, Panel, dateLabel, useAction, useResource } from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { ApiClientError } from '../../lib/api-client';

const devicesSchema = z.array(
  z.object({ id: z.string(), platform: z.string(), updatedAt: z.iso.datetime() }),
);
const deviceSchema = z.object({ id: z.string(), platform: z.string() });
const configSchema = z.object({
  apiKey: z.string().min(1),
  projectId: z.string().min(1),
  messagingSenderId: z.string().min(1),
  appId: z.string().min(1),
  vapidKey: z.string().min(1),
});

type FirebaseApp = object;
const firebaseVersion = '12.6.0';

async function browserToken(config: z.output<typeof configSchema>) {
  const appUrl = `https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-app.js`;
  const messagingUrl = `https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-messaging.js`;
  const [appApi, messaging] = await Promise.all([
    import(/* @vite-ignore */ appUrl) as Promise<{
      getApps: () => FirebaseApp[];
      initializeApp: (config: object) => FirebaseApp;
    }>,
    import(/* @vite-ignore */ messagingUrl) as Promise<{
      isSupported: () => Promise<boolean>;
      getMessaging: (app: FirebaseApp) => object;
      getToken: (
        instance: object,
        options: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration },
      ) => Promise<string>;
    }>,
  ]);
  if (!(await messaging.isSupported())) return '';
  const { vapidKey, ...appConfig } = config;
  const app = appApi.getApps()[0] ?? appApi.initializeApp(appConfig);
  return messaging.getToken(messaging.getMessaging(app), {
    vapidKey,
    serviceWorkerRegistration: await navigator.serviceWorker.register('/sw.js'),
  });
}

export function PushSettings() {
  const { request } = useIdentity();
  const devices = useResource('/me/push-devices', devicesSchema);
  const action = useAction();
  const config = configSchema.safeParse({
    apiKey: import.meta.env.VITE_FCM_API_KEY,
    projectId: import.meta.env.VITE_FCM_PROJECT_ID,
    messagingSenderId: import.meta.env.VITE_FCM_SENDER_ID,
    appId: import.meta.env.VITE_FCM_APP_ID,
    vapidKey: import.meta.env.VITE_FCM_VAPID_KEY,
  });
  const browser =
    'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
  return (
    <Panel title="Push devices">
      <Feedback error={devices.error} loading={devices.loading} retry={devices.reload} />
      <Feedback notice={action.notice} error={action.error} />
      {devices.data?.length ? (
        <ul className="record-list">
          {devices.data.map((row) => (
            <li key={row.id}>
              <div>
                <strong>{row.platform === 'web' ? 'Web browser' : 'Android device'}</strong>
                <small>Registered {dateLabel(row.updatedAt)}</small>
              </div>
              <button
                type="button"
                className="text-button"
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await request(
                      `/me/push-devices/${row.id}`,
                      z.object({ revoked: z.boolean() }),
                      json('DELETE'),
                    );
                    devices.reload();
                  }, 'Device revoked.')
                }
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No push devices registered.</p>
      )}
      {config.success && browser && (
        <div>
          <button
            type="button"
            className="button secondary"
            disabled={action.busy}
            onClick={() => {
              void action.run(async () => {
                const state = await Notification.requestPermission();
                if (state !== 'granted') {
                  throw new ApiClientError(
                    'Allow notifications in your browser to register this device.',
                    400,
                  );
                }
                const token = await browserToken(config.data);
                if (!token) {
                  throw new ApiClientError('Web push is unavailable in this browser.', 400);
                }
                await request(
                  '/me/push-devices',
                  deviceSchema,
                  json('POST', { token, platform: 'web' }),
                );
                devices.reload();
              }, 'Browser registered for push.');
            }}
          >
            Register this browser
          </button>
        </div>
      )}
      {(!config.success || !browser) && (
        <p className="muted">Your inbox shows updates on this device.</p>
      )}
    </Panel>
  );
}
