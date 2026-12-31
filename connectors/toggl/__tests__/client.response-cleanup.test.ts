import { type ToolCallContext, withToolCallContext } from '@dxheroes/mcp-kit';
import { describe, expect, it } from 'vitest';
import { mockFetch, newClient, setupTogglClientTest } from './client.helpers.js';

function heldResponse(status: number) {
  const events: string[] = [];
  const controller = new AbortController();
  let started!: () => void;
  const cancelling = new Promise<void>((resolve) => {
    started = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const response = new Response(
    new ReadableStream({
      async cancel() {
        events.push('cancel');
        started();
        await held;
        events.push('settled');
        throw new Error('private cleanup failure');
      },
    }),
    { status },
  );
  const pending = new Set<Promise<unknown>>();
  const context: ToolCallContext = {
    signal: controller.signal,
    trackWork(run) {
      const task = run();
      pending.add(task);
      const done = () => pending.delete(task);
      task.then(done, done);
      return task;
    },
  };
  return {
    response,
    context,
    controller,
    cancelling,
    events,
    pending,
    async finish() {
      release();
      await Promise.allSettled([...pending]);
    },
  };
}

describe('Toggl response cleanup', () => {
  setupTogglClientTest();

  it('starts discarding the 429 before waiting and preserves the final error body', async () => {
    const first = heldResponse(429);
    mockFetch
      .mockResolvedValueOnce(first.response)
      .mockResolvedValueOnce(new Response('workspace quota exceeded', { status: 429 }));
    const client = newClient(undefined, undefined, undefined, {
      maxRateLimitAttempts: 2,
      sleep: async (ms) => {
        first.events.push(`wait ${ms}`);
      },
    });
    try {
      await expect(
        withToolCallContext(first.context, () => client.listWorkspaces()),
      ).rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'workspace quota exceeded' });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(first.events).toEqual(['cancel', 'wait 1000']);
      expect(first.pending.size).toBe(1);
    } finally {
      await first.finish();
    }
    expect(first.events).toEqual(['cancel', 'wait 1000', 'settled']);
    expect(first.pending.size).toBe(0);
  });

  it('keeps the discarded response tracked if the retry wait is interrupted', async () => {
    const first = heldResponse(429);
    mockFetch.mockResolvedValueOnce(first.response);
    const reason = new DOMException('caller disconnected', 'AbortError');
    // Override the test helper's no-op sleep so the host can interrupt the real retry timer.
    const client = newClient(undefined, undefined, undefined, { sleep: undefined });
    try {
      const request = withToolCallContext(first.context, () => client.listWorkspaces());
      await Promise.race([first.cancelling, request]);
      first.controller.abort(reason);
      await expect(request).rejects.toMatchObject({ name: 'AbortError', cause: reason });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(first.events).toEqual(['cancel']);
      expect(first.pending.size).toBe(1);
    } finally {
      await first.finish();
    }
    expect(first.events).toEqual(['cancel', 'settled']);
  });

  it('preserves DELETE success if a response implementation throws on cancel', async () => {
    const response = new Response('unused');
    const body = response.body;
    if (!body) throw new Error('Missing test response body');
    body.cancel = () => {
      throw new Error('private cleanup failure');
    };
    mockFetch.mockResolvedValueOnce(response);
    await expect(
      newClient().deleteTimeEntry({ workspace_id: 42, time_entry_id: 99 }),
    ).resolves.toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('returns DELETE success while the host still tracks disposal of the unused body', async () => {
    const result = heldResponse(200);
    mockFetch.mockResolvedValueOnce(result.response);
    try {
      await expect(
        withToolCallContext(result.context, () =>
          newClient().deleteTimeEntry({ workspace_id: 42, time_entry_id: 99 }),
        ),
      ).resolves.toBeUndefined();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.events).toEqual(['cancel']);
      expect(result.pending.size).toBe(1);
    } finally {
      await result.finish();
    }
    expect(result.events).toEqual(['cancel', 'settled']);
    expect(result.pending.size).toBe(0);
  });
});
