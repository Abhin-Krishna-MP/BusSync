import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const envDir = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, '');
  return {
    plugins: [react()],
    envDir,
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api/v1': {
          target: `http://127.0.0.1:${Number(env.BUSYNC_DEV_API_PORT ?? 3000)}`,
          changeOrigin: true,
        },
      },
    },
  };
});
