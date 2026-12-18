import { z } from 'zod';
import { HttpError } from '../utils/http.js';

export function validate<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'The request data did not match the expected format.',
    );
  }
  return result.data;
}
