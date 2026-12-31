/** Check the monotonic clock too: an overdue timer can still be waiting for the event loop. */
export function requestDeadline(ms: number, onExpire?: () => void) {
  const controller = new AbortController();
  let expiresAt = performance.now() + ms;
  const expire = () => {
    if (controller.signal.aborted) return;
    controller.abort(new Error('Request cancelled or deadline exceeded'));
    onExpire?.();
  };
  const timer = setTimeout(expire, ms);
  return {
    signal: controller.signal,
    onExpire,
    check() {
      if (performance.now() >= expiresAt) expire();
    },
    refresh() {
      expiresAt = performance.now() + ms;
      timer.refresh();
    },
    fail(error: Error) {
      controller.abort(error);
    },
    dispose: () => clearTimeout(timer),
  };
}
export type RequestDeadline = Pick<
  ReturnType<typeof requestDeadline>,
  'signal' | 'check' | 'onExpire'
>;

/** HTTP starts its absolute clock at ingress. Stdio gets a fresh clock per message. */
export function requestBudget(
  parent: AbortSignal,
  absolute: number | RequestDeadline,
  idleMs: number,
) {
  const owned = typeof absolute === 'number' ? requestDeadline(absolute) : undefined;
  const total = typeof absolute === 'number' ? owned! : absolute;
  const idle = requestDeadline(idleMs, total.onExpire);
  const signal = AbortSignal.any([parent, total.signal, idle.signal]);
  function check() {
    total.check();
    idle.check();
    signal.throwIfAborted();
  }
  let disposed = false;
  return {
    signal,
    check,
    // Stop waiting for the result, but let the adapter keep tracking the original promise.
    async run<T>(start: () => Promise<T>): Promise<T> {
      check();
      let abort!: () => void;
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      });
      try {
        return await Promise.race([start(), cancelled]);
      } finally {
        signal.removeEventListener('abort', abort);
        check();
      }
    },
    progress() {
      if (disposed) return false;
      check();
      idle.refresh();
      return true;
    },
    progressFailed(): never {
      // Transport errors can contain private details. Gemini cancels only on an aborted signal.
      idle.fail(new Error('Progress delivery failed'));
      throw signal.reason;
    },
    dispose() {
      disposed = true;
      owned?.dispose();
      idle.dispose();
    },
  };
}
