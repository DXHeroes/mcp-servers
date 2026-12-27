import { getEventListeners } from 'node:events';
import { expect, it, vi } from 'vitest';
import { runWorker } from '../src/index.js';

const job = new URL('./job.mjs', import.meta.url);

it('interrupts active work and removes queued work before a slot opens', async () => {
  const active = new AbortController();
  const queued = new AbortController();
  const gate = new SharedArrayBuffer(8);
  const jobs = Array.from({ length: 2 }, () => runWorker(job, gate, active.signal));
  try {
    await vi.waitFor(() => expect(Atomics.load(new Int32Array(gate), 0)).toBe(2));
    const waiting = runWorker(job, null, queued.signal);
    queued.abort();
    await expect(waiting).rejects.toThrow('Processing failed');
    expect(getEventListeners(queued.signal, 'abort')).toHaveLength(0);
  } finally {
    active.abort();
    await Promise.all(jobs.map((p) => expect(p).rejects.toThrow('Processing failed')));
  }
  expect(getEventListeners(active.signal, 'abort')).toHaveLength(0);
  await expect(runWorker(job, null)).resolves.toEqual([[], []]);
});

it.each(['crash', 'disconnect'])('sanitizes %s and releases the signal', async (mode) => {
  const signal = new AbortController().signal;
  await expect(runWorker(job, mode, signal)).rejects.toThrow(/^Processing failed$/);
  expect(getEventListeners(signal, 'abort')).toHaveLength(0);
});
