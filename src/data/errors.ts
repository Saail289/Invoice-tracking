export class PermissionError extends Error {
  readonly kind = 'permission';
  constructor(action: string) {
    super(`Not permitted: your role cannot ${action}.`);
    this.name = 'PermissionError';
  }
}

export class AuthError extends Error {
  readonly kind = 'auth';
  constructor(message = 'Please log in.') {
    super(message);
    this.name = 'AuthError';
  }
}

export class ValidationError extends Error {
  readonly kind = 'validation';
  constructor(
    message: string,
    public readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  readonly kind = 'not-found';
  constructor(what: string) {
    super(`${what} not found.`);
    this.name = 'NotFoundError';
  }
}

export const isPermissionError = (e: unknown): e is PermissionError => e instanceof PermissionError;
export const isValidationError = (e: unknown): e is ValidationError => e instanceof ValidationError;
