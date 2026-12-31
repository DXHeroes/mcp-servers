import { Worker } from 'node:worker_threads';

const waiting = new Set<() => void>();
let active = 0;
let downloading = 0;

export class WorkerQueueFullError extends Error {
  constructor() {
    super('The local response queue is full. Try again later.');
  }
}

// Keep the slot until exit, even when the caller has already disconnected.
function release() {
  active--;
  waiting.values().next().value?.();
}

type StartWorker = (entry: URL, workerData: unknown) => Promise<unknown>;

/** Reserve before dispatch. Transfer the reservation to the queue synchronously. */
export async function withWorkerSlot<T>(
  signal: AbortSignal | undefined,
  request: (run: StartWorker) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw new Error('Processing failed');
  if (downloading + waiting.size + active >= 10) throw new WorkerQueueFullError();
  downloading++;
  let reserved = true;
  function releaseDownload() {
    if (!reserved) return;
    reserved = false;
    downloading--;
    signal?.removeEventListener('abort', releaseDownload);
  }
  // Fetch may ignore abort and never settle.
  signal?.addEventListener('abort', releaseDownload, { once: true });
  try {
    return await request((entry, data) => {
      if (!reserved) throw new Error('Processing failed');
      releaseDownload();
      return enqueue(entry, data, signal);
    });
  } finally {
    releaseDownload();
  }
}

export function runWorker(entry: URL, workerData: unknown, signal?: AbortSignal): Promise<unknown> {
  return withWorkerSlot(signal, (run) => run(entry, workerData));
}

/** One trusted connector module per response. Never propagate worker exceptions. */
function enqueue(entry: URL, workerData: unknown, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let worker: Worker | undefined;
    let settle: (() => void) | undefined;
    function finish(done: () => void) {
      // The first result or abort wins. Keep the operation alive until the
      // worker has exited, even if the caller has already stopped waiting.
      if (settle) return;
      settle = done;
      signal?.removeEventListener('abort', fail);
      waiting.delete(start);
      if (worker) void worker.terminate();
      else done();
    }
    function fail() {
      finish(() => reject(new Error('Processing failed')));
    }
    function start() {
      waiting.delete(start);
      active++;
      try {
        worker = new Worker(entry, {
          workerData,
          env: {},
          execArgv: [],
          stdout: true,
          stderr: true,
          resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 32 },
        });
      } catch {
        release();
        fail();
        return;
      }
      worker.once('message', (result) => finish(() => resolve(result)));
      worker.once('messageerror', fail);
      worker.on('error', fail);
      worker.once('exit', () => {
        release();
        worker = undefined;
        if (settle) settle();
        else fail();
      });
    }
    if (signal?.aborted) return fail();
    signal?.addEventListener('abort', fail, { once: true });
    if (active < 2) start();
    else waiting.add(start);
  });
}
