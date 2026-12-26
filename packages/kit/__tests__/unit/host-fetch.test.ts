import { lookup } from 'node:dns/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { safeFetch, withToolCallContext, withToolCallDeadline } from '../../src/index.js';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '192.0.2.1', family: 4 }]),
}));

const url = 'https://service.test/items';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('local')),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('hands the original URL, options and entire redirect operation to the host once', async () => {
  const input = new URL(url);
  const init = {
    method: 'POST',
    headers: new Headers({ 'content-type': 'text/plain' }),
    body: 'payload',
    allowPrivate: true,
    maxRedirects: 0,
  };
  const response = Response.redirect('https://other.test/');
  const host = vi.fn<typeof safeFetch>().mockResolvedValue(response);
  const signal = new AbortController().signal;
  await expect(
    withToolCallContext({ signal, safeFetch: host }, () => safeFetch(input, init)),
  ).resolves.toBe(response);
  expect(host).toHaveBeenCalledExactlyOnceWith(input, { ...init, signal });
  expect(host.mock.calls[0]?.[0]).toBe(input);
  expect(host.mock.calls[0]?.[1]?.headers).toBe(init.headers);
  expect(lookup).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('propagates a host rejection without retrying a write locally', async () => {
  const error = new Error('Redirect denied');
  const host = vi.fn<typeof safeFetch>().mockRejectedValue(error);
  await expect(
    withToolCallContext({ signal: new AbortController().signal, safeFetch: host }, () =>
      safeFetch(url, { method: 'POST', body: 'payload' }),
    ),
  ).rejects.toBe(error);
  expect(host).toHaveBeenCalledTimes(1);
  expect(lookup).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['outer', 'inner', 'request'] as const)(
  'inherits the host across nested deadlines and forwards %s cancellation',
  async (source) => {
    const controllers = {
      outer: new AbortController(),
      inner: new AbortController(),
      request: new AbortController(),
    };
    const reason = new Error(source);
    const host = vi.fn<typeof safeFetch>(async (_, init) => {
      expect(init?.signal?.aborted).toBe(false);
      controllers[source].abort(reason);
      expect(init?.signal?.reason).toBe(reason);
      init?.signal?.throwIfAborted();
      return new Response();
    });
    await expect(
      withToolCallContext({ signal: controllers.outer.signal, safeFetch: host }, () =>
        withToolCallDeadline(1000, () =>
          withToolCallDeadline(500, () => safeFetch(url, { signal: controllers.request.signal }), {
            signal: controllers.inner.signal,
          }),
        ),
      ),
    ).rejects.toBe(reason);
    expect(host).toHaveBeenCalledTimes(1);
    expect(host.mock.calls[0]?.[1]?.signal?.reason).toBe(reason);
    expect(lookup).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  'cancels transport synchronously through a fresh context (extra deadline: %s)',
  async (extraDeadline) => {
    const outer = new AbortController();
    const fresh = new AbortController();
    const reason = new Error('External cancellation');
    let observed: unknown;
    const transport: typeof safeFetch = async (_, init) => {
      outer.abort(reason);
      observed = init?.signal?.reason;
      return new Response();
    };
    const request = () => safeFetch(url);
    await expect(
      withToolCallDeadline(
        500,
        () =>
          withToolCallContext({ signal: fresh.signal, safeFetch: transport }, () =>
            extraDeadline ? withToolCallDeadline(1000, request) : request(),
          ),
        { signal: outer.signal },
      ),
    ).rejects.toBe(reason);
    expect(observed).toBe(reason);
    expect(fresh.signal.aborted).toBe(false);
  },
);

it('scopes host overrides and cancellation to one of two concurrent child contexts', async () => {
  const parent = new AbortController();
  const child = new AbortController();
  const host = vi.fn<typeof safeFetch>().mockResolvedValue(new Response());
  const reason = new Error('Child cancelled');
  const override: typeof safeFetch = async (_, init) => {
    await Promise.resolve();
    child.abort(reason);
    init?.signal?.throwIfAborted();
    return new Response();
  };
  await withToolCallDeadline(
    1000,
    async () => {
      await Promise.all([
        expect(
          withToolCallContext({ signal: child.signal, safeFetch: override }, () => safeFetch(url)),
        ).rejects.toBe(reason),
        withToolCallContext({ signal: new AbortController().signal }, async () => {
          await Promise.resolve();
          await safeFetch(url);
        }),
      ]);
      await safeFetch(url);
      expect(host).toHaveBeenCalledTimes(2);
      for (const [, init] of host.mock.calls) expect(init?.signal?.aborted).toBe(false);
    },
    { signal: parent.signal, safeFetch: host },
  );
  expect(parent.signal.aborted).toBe(false);
  expect(lookup).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('reuses one signal shared by both contexts and the request', async () => {
  const signal = new AbortController().signal;
  const host = vi.fn<typeof safeFetch>().mockResolvedValue(new Response());
  await withToolCallContext({ signal, safeFetch: host }, () =>
    withToolCallContext({ signal }, () => safeFetch(url, { signal })),
  );
  expect(host.mock.calls[0]?.[1]?.signal).toBe(signal);
});

it.each(['outer', 'request'])('does not dispatch after a prior %s abort', async (source) => {
  const reason = new Error(source);
  const signal = source === 'outer' ? AbortSignal.abort(reason) : new AbortController().signal;
  const host = vi.fn<typeof safeFetch>();
  await expect(
    withToolCallContext({ signal, safeFetch: host }, () =>
      safeFetch(url, { signal: source === 'request' ? AbortSignal.abort(reason) : undefined }),
    ),
  ).rejects.toBe(reason);
  expect(host).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('checks the earlier monotonic deadline before dispatch even while timers are delayed', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const host = vi.fn<typeof safeFetch>();
  await expect(
    withToolCallContext({ signal: new AbortController().signal, safeFetch: host }, () =>
      withToolCallDeadline(100, () =>
        withToolCallDeadline(500, async () => {
          now.mockReturnValue(101);
          return safeFetch(url);
        }),
      ),
    ),
  ).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(host).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('isolates concurrent host policies from each other and standalone fetch', async () => {
  const local = fetch;
  const run = (status: number) =>
    withToolCallContext(
      {
        signal: new AbortController().signal,
        safeFetch: async () => new Response(null, { status }),
      },
      async () => {
        await Promise.resolve();
        expect(fetch).toBe(local);
        return safeFetch(url);
      },
    );
  const responses = await Promise.all([run(201), run(403), safeFetch(url)]);
  expect(responses.map((response) => response.status)).toEqual([201, 403, 200]);
  expect(lookup).toHaveBeenCalledExactlyOnceWith('service.test', { all: true });
  expect(local).toHaveBeenCalledExactlyOnceWith(url, { redirect: 'manual' });
});
