import { AsyncLocalStorage } from 'node:async_hooks';
import { trackToolCleanup } from './call-context.js';
import { fetchWithPolicy, type SafeFetchOptions } from './ssrf.js';

const current = new AsyncLocalStorage<WriteAttempt>();
type WriteRequest = Pick<SafeFetchOptions, 'headers' | 'signal' | 'allowPrivate'> & {
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: string;
};

function rejected(status: number): boolean {
  return status >= 400 && status < 500 && ![408, 421, 499].includes(status);
}

/** One attempt per tool call. Concurrent calls may share the same authenticated client. */
export class WriteAttempt {
  private started = false;
  private rejection?: { error: string; message: string; hint?: string };

  run<T>(handler: () => Promise<T>): Promise<T> {
    return current.run(this, handler);
  }

  /** Hand off a serialized write after authentication, without following redirects. */
  static async fetch(url: string | URL, init: WriteRequest): Promise<Response> {
    const attempt = current.getStore();
    // Fetch can replay even a POST on HTTP 421 if the body is absent or reusable.
    // A one-shot stream prevents that replay. Preserve the byte length for HTTP/1.1.
    const bytes = new TextEncoder().encode(init.body ?? '');
    const headers = new Headers(init.headers);
    headers.set('Content-Length', String(bytes.byteLength));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (bytes.byteLength) controller.enqueue(bytes);
        controller.close();
      },
    });
    const request = {
      ...init,
      headers,
      body,
      duplex: 'half',
      // Bun can retry a bodyless DELETE on a fresh socket when a reused one closes.
      keepalive: false,
      redirect: 'error',
      maxRedirects: 0,
    } as const;
    const response = await fetchWithPolicy(url, request, () => {
      if (attempt) attempt.started = true;
    });
    // Pending, partial and multi-status replies cannot confirm the whole operation.
    if ([202, 206, 207].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Unconfirmed write (HTTP ${response.status}).`);
    }
    return response;
  }

  /** Save only safe details before reading or discarding a rejection body can trigger cancellation. */
  static recordRejection(status: number, code: string, message: string, hint?: string): void {
    const attempt = current.getStore();
    if (attempt?.started && rejected(status)) attempt.rejection = { error: code, message, hint };
  }

  static async readErrorMessage(
    response: Response,
    code: string,
    hint?: string,
    jsonMessage?: (data: unknown) => unknown,
  ): Promise<string> {
    const message = `The provider returned HTTP ${response.status}.`;
    if (!rejected(response.status)) {
      trackToolCleanup(response.body?.cancel());
      return message;
    }
    WriteAttempt.recordRejection(response.status, code, message, hint);
    try {
      const text = await response.text();
      const type = response.headers?.get('content-type') ?? '';
      if (!text.trim()) return message;
      if (!/^\s*[[{"]/.test(text) && !/[/+]json\b/i.test(type)) return text;
      const data: unknown = JSON.parse(text);
      if (!jsonMessage) return text;
      const detail = jsonMessage(data);
      return typeof detail === 'string' && detail ? detail : message;
    } catch {
      return message;
    }
  }

  /** Keep completed rejections on the connector's regular error path. */
  failureResult(timeout: boolean, upstream?: { status: number; code: string }) {
    if (!this.started || (upstream && rejected(upstream.status))) return;

    // Transport errors and JSON parse failures can contain fragments of a private document.
    const payload = this.rejection ?? {
      error: timeout ? 'UPSTREAM_TIMEOUT' : (upstream?.code ?? 'API_ERROR'),
      message: timeout
        ? 'The provider did not respond before the tool deadline.'
        : 'The provider did not confirm the write.',
      retryable: false,
      hint: 'The write outcome is unknown. Do not retry automatically. Check the record directly in every possible destination account before retrying.',
    };
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(payload) }] };
  }
}
