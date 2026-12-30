import { spawn } from 'node:child_process';
import console from 'node:console';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { loadEnv } from 'vite';

const repo = new URL('../../../', import.meta.url);
const previewDirectory = new URL('data/', repo);
const env = loadEnv('demo', fileURLToPath(repo), '');
const require = createRequire(import.meta.url);
const apiPort = env.BUSYNC_DEV_API_PORT ?? '3017';
const webPort = env.BUSYNC_DEMO_WEB_PORT ?? '5173';
const viteBin = new URL('bin/vite.js', pathToFileURL(require.resolve('vite/package.json')));
const demoPassword = env.BUSYNC_PREVIEW_PASSWORD ?? 'BusyncDemo2026!';

async function previewKey() {
  if (env.BUSYNC_PREVIEW_KEY) return env.BUSYNC_PREVIEW_KEY;
  await mkdir(previewDirectory, { recursive: true });
  const keyFile = new URL('busync-preview-mfa.key', previewDirectory);
  try {
    await writeFile(keyFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return readFile(keyFile, 'utf8');
}

const children = [];
let stopping = false;
function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children) child.kill();
}

function monitor(child) {
  children.push(child);
  child.on('error', (error) => {
    console.error(error.message);
    stop(1);
  });
  child.on('exit', (code) => stop(code ?? 1));
}

process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());

const api = spawn(
  process.execPath,
  ['--conditions=development', '--import', 'tsx', 'tests/people/preview.ts'],
  {
    cwd: fileURLToPath(repo),
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    env: {
      ...process.env,
      NODE_ENV: 'development',
      API_HOST: '127.0.0.1',
      API_PORT: apiPort,
      MONGODB_URI:
        env.BUSYNC_DEMO_MONGODB_URI ??
        'mongodb://127.0.0.1:27017/busync_preview_local?directConnection=true',
      BUSYNC_PREVIEW_KEY: await previewKey(),
      BUSYNC_PREVIEW_PASSWORD: demoPassword,
      WEB_ALLOWED_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}`,
    },
  },
);
monitor(api);

api.once('message', (message) => {
  if (stopping || message !== 'busync-preview-ready') return;
  monitor(
    spawn(process.execPath, [fileURLToPath(viteBin), '--mode', 'demo', '--port', webPort], {
      stdio: 'inherit',
      env: {
        ...process.env,
        BUSYNC_DEV_API_PORT: apiPort,
        VITE_API_URL: '',
      },
    }),
  );
});
