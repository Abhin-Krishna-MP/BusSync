import process from 'node:process';
import { URL } from 'node:url';
import { performance } from 'node:perf_hooks';
import console from 'node:console';
const { fetch, AbortSignal } = globalThis;
import { setTimeout as delay } from 'node:timers/promises';
import { API_BASE_PATH, entityIdSchema, locationInput } from '@busync/contracts';

const [tripId, sessionId, deviceId, longitudeText, latitudeText, countText = '12'] =
  process.argv.slice(2);
const token = process.env.BUSYNC_SIM_ACCESS_TOKEN;
const base = new URL(process.env.BUSYNC_SIM_ORIGIN ?? 'http://127.0.0.1:3000');
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) ||
  base.username ||
  base.password ||
  base.pathname !== '/' ||
  base.search ||
  base.hash
)
  throw new Error('Use a local synthetic API origin.');
entityIdSchema.parse(tripId);
entityIdSchema.parse(sessionId);
const longitude = Number(longitudeText);
const latitude = Number(latitudeText);
const count = Number(countText);
if (
  !token ||
  !Number.isInteger(count) ||
  count < 1 ||
  count > 120 ||
  !deviceId ||
  !Number.isFinite(longitude) ||
  !Number.isFinite(latitude)
) {
  throw new Error(
    'Set BUSYNC_SIM_ACCESS_TOKEN and supply trip, session, device, longitude, latitude and optional sample count.',
  );
}
const url = new URL(`${API_BASE_PATH}/trips/${tripId}/location`, base);
let lastSequence = Date.now();
const start = performance.now();
for (let index = 0; index < count; index++) {
  const body = locationInput.parse({
    sessionId,
    deviceId,
    longitude: longitude + index * 0.0005,
    latitude,
    sequence: ++lastSequence,
    capturedAt: new Date().toISOString(),
    accuracy: 10,
    speed: 4.5,
  });
  const before = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  console.log(
    JSON.stringify({
      status: response.status,
      accepted: result.data?.accepted,
      latencyMs: Math.round(performance.now() - before),
      requestId: response.headers.get('X-Request-Id'),
    }),
  );
  if (!response.ok) process.exit(1);
  const next = start + (index + 1) * 12_000;
  if (index + 1 < count) await delay(Math.max(0, next - performance.now()));
}
