import type { ErrorRequestHandler, RequestHandler } from 'express';
import { HttpError, sendError } from '../utils/http.js';

export const notFound: RequestHandler = (_request, _response, next) => {
  next(new HttpError(404, 'NOT_FOUND', 'The requested endpoint was not found.'));
};

export const handleError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof HttpError) {
    sendError(response, error);
    return;
  }

  if (error && typeof error === 'object' && 'type' in error) {
    switch (error.type) {
      case 'entity.parse.failed':
      case 'request.size.invalid':
      case 'request.aborted':
        sendError(response, new HttpError(400, 'INVALID_BODY', 'The request body is invalid.'));
        return;
      case 'entity.too.large':
        sendError(response, new HttpError(413, 'BODY_TOO_LARGE', 'The request body is too large.'));
        return;
      case 'encoding.unsupported':
      case 'charset.unsupported':
        sendError(
          response,
          new HttpError(415, 'UNSUPPORTED_BODY', 'The request encoding is unsupported.'),
        );
        return;
    }
  }

  console.error(JSON.stringify({ event: 'http.error', requestId: response.locals.requestId }));
  sendError(response, new HttpError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'));
};
