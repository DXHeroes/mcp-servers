import { RateLimitQueueRefusedError } from '@dxheroes/mcp-kit';
import { ResponseReadError, WorkerQueueFullError } from '@dxheroes/mcp-provider-json';
import { StaleCursor } from './statement.js';

export function failure(code: string, message: string, retryAfterSeconds?: number) {
  const structuredContent = {
    code,
    message,
    retryable: retryAfterSeconds !== undefined && code !== 'STALE_CURSOR',
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
  return {
    isError: true,
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
}

export function statusError(status: number) {
  switch (status) {
    case 401:
    case 403:
      return failure('ACCESS_DENIED', 'Check the Fio read-only token and its permissions.');
    case 409:
    case 429:
      return failure('RATE_LIMITED', 'Wait before requesting another statement.', 30);
    case 413:
      return failure(
        'PERIOD_TOO_LARGE',
        'Use fio_get_period with shorter date ranges. Lowering limit reduces only the MCP result. Fio still sends the entire statement.',
      );
    case 422:
      return failure(
        'STRONG_AUTH_REQUIRED',
        'Use strong authentication in Fio internet banking to authorize access to older transactions.',
      );
    default:
      return status >= 500
        ? failure('UPSTREAM_UNAVAILABLE', 'Fio is temporarily unavailable.', 30)
        : failure('UNEXPECTED_STATUS', 'Fio returned an unexpected HTTP status.');
  }
}

export function callError(error: unknown, cancelled: boolean) {
  if (cancelled) return failure('CANCELLED', 'The request was cancelled.');
  if (error instanceof DOMException && error.name === 'TimeoutError')
    return failure('TIMEOUT', 'The Fio request exceeded its deadline.', 30);
  if (error instanceof RateLimitQueueRefusedError)
    return failure(
      'RATE_LIMITED',
      'Wait before requesting another statement.',
      Math.ceil(error.queueWaitMs / 1000),
    );
  if (error instanceof WorkerQueueFullError) return failure('SERVICE_BUSY', error.message, 30);
  if (error instanceof StaleCursor)
    return failure(
      'STALE_CURSOR',
      'Discard all previous pages. Wait 30 seconds, then restart without a cursor.',
      30,
    );
  if (error instanceof ResponseReadError) {
    if (error.code === 'TOO_LARGE') return statusError(413);
    return failure('READ_FAILED', 'Could not read the Fio response.', 30);
  }
  return failure('INVALID_RESPONSE', 'Fio did not return a usable statement.', 30);
}
