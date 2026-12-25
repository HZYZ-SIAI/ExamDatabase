export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string, code = 'BAD_REQUEST', details?: unknown): AppError {
  return new AppError(400, code, message, details);
}

export function notFound(message: string, code = 'NOT_FOUND', details?: unknown): AppError {
  return new AppError(404, code, message, details);
}

export function conflict(message: string, code = 'CONFLICT', details?: unknown): AppError {
  return new AppError(409, code, message, details);
}

export function forbidden(message: string, code = 'FORBIDDEN', details?: unknown): AppError {
  return new AppError(403, code, message, details);
}

export function payloadTooLarge(message: string, details?: unknown): AppError {
  return new AppError(413, 'PAYLOAD_TOO_LARGE', message, details);
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
