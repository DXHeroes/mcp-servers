import { afterEach, expect, it, vi } from 'vitest';
import {
  callSignal,
  checkToolCallDeadline,
  trackToolCleanup,
  trackToolWork,
  withToolCallContext,
  withToolCallDeadline,
} from '../../src/utils/call-context.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it('keeps concurrent hosts and unhosted work independent across awaits', async () => {
  const completed: string[] = [];
  const invoke = (id: string) =>
    withToolCallDeadline(
      1000,
      async () => {
        await Promise.resolve();
        return trackToolWork(async () => id);
      },
      {
        signal: new AbortController().signal,
        async trackWork(run) {
          const value = await run();
          completed.push(`${id}:${value}`);
          return value;
        },
      },
    );
  expect(await Promise.all([invoke('a'), invoke('b'), trackToolWork(async () => 'local')])).toEqual(
    ['a', 'b', 'local'],
  );
  expect(completed.sort()).toEqual(['a:a', 'a:a', 'b:b', 'b:b']);
});
it('disposes its signal and timer after success without aborting its caller', async () => {
  const controller = new AbortController();
  let signal: AbortSignal | undefined;
  expect(
    await withToolCallDeadline(
      1000,
      async () => {
        signal = callSignal();
        return 42;
      },
      { signal: controller.signal },
    ),
  ).toBe(42);
  expect(signal?.aborted).toBe(true);
  expect(controller.signal.aborted).toBe(false);
});
it('never lets a nested budget extend its parent deadline', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  await expect(
    withToolCallDeadline(20, async () => {
      now.mockReturnValue(10);
      return withToolCallDeadline(1000, async () => {
        now.mockReturnValue(25);
        checkToolCallDeadline();
        return 'late';
      });
    }),
  ).rejects.toMatchObject({ name: 'TimeoutError' });
});
it('retains an ambient caller abort when no explicit context is supplied', async () => {
  await expect(
    withToolCallContext({ signal: AbortSignal.abort() }, () =>
      withToolCallDeadline(1000, async () => 42),
    ),
  ).rejects.toBeDefined();
});
it.each(['context', 'deadline', 'explicit'])(
  'preserves the host receiver in a nested %s',
  async (mode) => {
    const host = {
      active: 0,
      signal: new AbortController().signal,
      async trackWork<T>(run: () => Promise<T>) {
        this.active++;
        try {
          return await run();
        } finally {
          this.active--;
        }
      },
    };
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = async () => trackToolCleanup(held);
    try {
      if (mode === 'explicit') await withToolCallDeadline(1000, work, host);
      else
        await withToolCallContext(host, () =>
          mode === 'context'
            ? withToolCallContext({ signal: host.signal }, work)
            : withToolCallDeadline(1000, work),
        );
      expect(host.active).toBe(1);
    } finally {
      release();
      await held;
    }
    expect(host.active).toBe(0);
  },
);
it.each(['timeout', 'abort'])(
  'keeps the host tracking late work after a nested %s, without delaying the caller',
  async (mode) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const caller = new AbortController();
    const reason = new Error('caller left');
    let active = 0;
    async function trackWork<T>(run: () => Promise<T>) {
      active++;
      try {
        return await run();
      } finally {
        active--;
      }
    }
    let finish!: () => void;
    const paused = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const fresh = { signal: new AbortController().signal };
    const host = { signal: caller.signal, trackWork };
    const work = vi.fn(async () => {
      await paused;
      throw new Error('late failure');
    });
    const result = withToolCallContext(host, () =>
      withToolCallDeadline(1000, () =>
        withToolCallContext(fresh, () => withToolCallDeadline(50, work, fresh)),
      ),
    );
    const done =
      mode === 'timeout'
        ? expect(result).rejects.toMatchObject({ name: 'TimeoutError' })
        : expect(result).rejects.toBe(reason);
    try {
      await vi.advanceTimersByTimeAsync(49);
      expect(work).toHaveBeenCalledOnce();
      if (mode === 'abort') caller.abort(reason);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(active).toBe(1);
    } finally {
      finish();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(active).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  },
);
it.each([0, -1, Infinity, NaN])(
  'refuses invalid deadline %s without invoking work',
  async (timeout) => {
    const run = vi.fn(async () => 42);
    await expect(withToolCallDeadline(timeout, run)).rejects.toThrow('Invalid tool deadline');
    expect(run).not.toHaveBeenCalled();
  },
);
it('prefers monotonic expiry to a late provider failure before the timer dispatches', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  await expect(
    withToolCallDeadline(20, async () => {
      now.mockReturnValue(25);
      throw new Error('Late provider failure');
    }),
  ).rejects.toMatchObject({ name: 'TimeoutError' });
});
