import type { ApiErrorBody, ApiResponse } from '@busync/contracts';
import type { Response } from 'express';

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export function sendData<T>(response: Response, data: T, meta?: Record<string, unknown>) {
  const body: ApiResponse<T> = meta ? { data, meta } : { data };
  response.json(body);
}

export function sendError(response: Response, error: HttpError) {
  const body: ApiErrorBody = {
    error: { code: error.code, message: error.message, requestId: response.locals.requestId },
  };
  response.status(error.status).json(body);
}
