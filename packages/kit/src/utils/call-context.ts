import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import type { ToolCallContext } from '../abstractions/McpServer.js';

const calls = new AsyncLocalStorage<ToolCallContext>();
// A host may keep its active operation count on the context object itself.
function workTracker(context?: ToolCallContext): ToolCallContext['trackWork'] {
  const owner = context?.trackWork ? context : calls.getStore();
  return owner?.trackWork?.bind(owner);
}
/** Async-local context follows one call without mutating shared credentials or clients. */
export function withToolCallContext<T>(
  context: ToolCallContext,
  run: () => Promise<T>,
): Promise<T> {
  const parent = calls.getStore();
  if (!parent) return calls.run(context, run);
  const signal = combineSignals(parent.signal, context.signal);
  const safeFetch = context.safeFetch ?? parent.safeFetch;
  const trackWork = workTracker(context);
  return calls.run({ ...context, signal, safeFetch, trackWork }, run);
}
/** Track each operation that can outlive a deadline or a failing sibling in Promise.all. */
export function trackToolWork<T>(run: () => Promise<T>): Promise<T> {
  const context = calls.getStore();
  return context?.trackWork ? context.trackWork(run) : run();
}
/** Let the host wait for cleanup without delaying or replacing the tool result. */
export function trackToolCleanup(cleanup: Promise<void> | undefined): void {
  if (cleanup) void trackToolWork(() => cleanup).catch(() => {});
}
export function hostSafeFetch(): ToolCallContext['safeFetch'] {
  return calls.getStore()?.safeFetch;
}
function combineSignals(signal: AbortSignal, other?: AbortSignal | null): AbortSignal {
  return other && other !== signal ? AbortSignal.any([signal, other]) : signal;
}
export function callSignal(existing?: AbortSignal | null): AbortSignal | undefined {
  const signal = calls.getStore()?.signal;
  return signal ? combineSignals(signal, existing) : (existing ?? undefined);
}
export function callDelay(ms: number): Promise<void> {
  return delay(ms, undefined, { signal: callSignal() });
}

interface ToolDeadline {
  expiresAt: number;
  controller: AbortController;
}
const deadlines = new AsyncLocalStorage<ToolDeadline>();
const deadlineError = () => new DOMException('Tool deadline exceeded', 'TimeoutError');

/** Check monotonic expiry as well as cancellation, including when timer dispatch is delayed. */
export function checkToolCallDeadline(): void {
  const deadline = deadlines.getStore();
  if (deadline && performance.now() >= deadline.expiresAt)
    deadline.controller.abort(deadlineError());
  callSignal()?.throwIfAborted();
}

/** Bound completion even when a collaborator (for example DNS) cannot observe cancellation. */
export async function withToolCallDeadline<T>(
  timeoutMs: number,
  run: () => Promise<T>,
  context?: ToolCallContext,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('Invalid tool deadline');
  const controller = new AbortController();
  const safeFetch = context?.safeFetch ?? hostSafeFetch();
  const trackWork = workTracker(context);
  const expiresAt = Math.min(
    performance.now() + timeoutMs,
    deadlines.getStore()?.expiresAt ?? Infinity,
  );
  const parent = callSignal();
  const signals = [controller.signal];
  if (parent) signals.push(parent);
  if (context && context.signal !== parent) signals.push(context.signal);
  const signal = signals.length === 1 ? controller.signal : AbortSignal.any(signals);
  const timer = setTimeout(
    () => controller.abort(deadlineError()),
    Math.max(0, expiresAt - performance.now()),
  );
  timer.unref?.();
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    return await deadlines.run({ expiresAt, controller }, () =>
      calls.run({ ...context, signal, safeFetch, trackWork }, async () => {
        const value = await Promise.race([
          Promise.resolve().then(() => {
            checkToolCallDeadline();
            return trackToolWork(run);
          }),
          cancelled,
        ]).catch((error) => {
          checkToolCallDeadline();
          throw error;
        });
        checkToolCallDeadline();
        return value;
      }),
    );
  } finally {
    signal.removeEventListener('abort', onAbort);
    clearTimeout(timer);
    controller.abort();
  }
}
