export { runWorker, WorkerQueueFullError, withWorkerSlot } from './worker.js';

/** Node 22 supplies the original token even for numbers outside IEEE-754 precision. */
export function parseExactJson(text: string): unknown {
  return parseProviderJson(text, 'source');
}

// In valid JSON each colon outside a string introduces exactly one object member.
function countMembers(text: string): number {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    else if (quoted && char === '\\') i++;
    else if (!quoted && char === ':') count++;
  }
  return count;
}

export function parseProviderJson(text: string, numbers: 'native' | 'source' = 'native'): unknown {
  // The reviver visits only surviving members, plus one synthetic root (also keyed '').
  let members = -1;
  try {
    const result: unknown = JSON.parse(
      text,
      function (this: unknown, _key: string, value: unknown, context?: { source?: string }) {
        if (!Array.isArray(this)) members++;
        if (numbers === 'native' || typeof value !== 'number') return value;
        if (!context?.source) throw new Error('Missing numeric source');
        return context.source;
      },
    );
    if (members !== countMembers(text)) throw new Error('Duplicate JSON member');
    return result;
  } catch {
    throw new Error('Invalid JSON');
  }
}

export class ResponseReadError extends Error {
  constructor(readonly code: 'READ_FAILED' | 'INVALID_UTF8' | 'TOO_LARGE' | 'ABORTED') {
    super('Response read failed');
  }
}

/** Fetch provides decompressed bytes. Content-Length may refer to compressed data. */
export async function readLimitedText(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
  trackCleanup?: (cleanup: Promise<void>) => void,
): Promise<string> {
  if (!response.body || response.body.locked || !Number.isSafeInteger(maxBytes) || maxBytes < 0)
    throw new ResponseReadError('READ_FAILED');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  // Only the first cancel() waits for the underlying source to finish.
  let cancellation: Promise<void> | undefined;
  const cancel = () => (cancellation ??= reader.cancel().catch(() => {}));
  signal?.addEventListener('abort', cancel, { once: true });
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      if (signal?.aborted) throw new ResponseReadError('ABORTED');
      const { done, value } = await reader.read().catch(() => {
        throw new ResponseReadError('READ_FAILED');
      });
      if (signal?.aborted) throw new ResponseReadError('ABORTED');
      bytes += value?.byteLength ?? 0;
      if (bytes > maxBytes) throw new ResponseReadError('TOO_LARGE');
      try {
        text += decoder.decode(value, { stream: !done });
      } catch {
        throw new ResponseReadError('INVALID_UTF8');
      }
      if (done) return text;
    }
  } catch (error) {
    // The abort listener can run in the caller's context. Register cleanup here,
    // in the original reader's async context, before returning the error.
    const cleanup = cancel();
    trackCleanup?.(cleanup);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
