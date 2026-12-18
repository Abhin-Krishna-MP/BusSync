import type { HealthStatus } from '@busync/contracts';
import { Router } from 'express';
import { authenticate } from '../../middleware/auth/index.js';
import { authorize } from '../../middleware/authorize/index.js';
import { HttpError, sendData } from '../../utils/http.js';

export function healthRouter(checkDatabase: () => Promise<void>) {
  const router = Router();
  router.get('/health', async (_request, response) => {
    try {
      await checkDatabase();
    } catch {
      throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'The API is temporarily unavailable.');
    }
    sendData<HealthStatus>(response, { status: 'ok' });
  });
  router.get('/ops/health', authenticate(), authorize(), () => {
    throw new HttpError(501, 'NOT_IMPLEMENTED', 'Operations health is not available yet.');
  });
  return router;
}
