import type { ToolCallContext } from '@dxheroes/mcp-kit';
import { expect, it, vi } from 'vitest';
import { FakturoidMcpServer } from '../src/server.js';
import { API_KEY, BASE, url } from './client.helpers.js';

async function start() {
  const server = new FakturoidMcpServer({
    apiKey: API_KEY,
    headerName: 'Authorization',
    headerValue: 'Bearer fixture',
  });
  await server.initialize();
  return server;
}

const expense = { lines: [{ name: 'Sample', unit_price: 12.75 }] };
const token = () => Response.json({ access_token: 'fixture', expires_in: 7200 });
type Fetch = NonNullable<ToolCallContext['safeFetch']>;

async function call(
  server: FakturoidMcpServer,
  safeFetch: Fetch,
  name = 'fakturoid_create_expense',
  args: unknown = expense,
  signal = new AbortController().signal,
) {
  const result = (await server.callTool(name, args, {
    signal,
    safeFetch,
  })) as { isError: boolean; content: [{ text: string }] };
  expect(result.isError).toBe(true);
  return JSON.parse(result.content[0].text);
}

it.each([
  [
    'lost response',
    async () => {
      throw new TypeError('connection closed');
    },
  ],
  ['partial JSON', async () => new Response('{"private":"incomplete')],
  ['accepted for later processing', async () => new Response(null, { status: 202 })],
  ['upstream timeout', async () => new Response(null, { status: 408 })],
  ['client closed request', async () => new Response(null, { status: 499 })],
  ['proxy error', async () => new Response('private', { status: 502 })],
] as const)('warns after a single expense POST: %s', async (_, reply) => {
  const send = vi.fn<Fetch>().mockResolvedValueOnce(token()).mockImplementationOnce(reply);
  const error = await call(await start(), send);
  expect(send.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
    [`${BASE}/oauth/token`, 'POST'],
    [url('expenses.json'), 'POST'],
  ]);
  expect(error).toMatchObject({
    error: 'API_ERROR',
    retryable: false,
    hint: expect.stringMatching(/unknown.*do not retry automatically.*every possible.*account/i),
  });
  expect(JSON.stringify(error)).not.toContain('private');
  expect(send.mock.calls[1]?.[1]?.maxRedirects).toBe(0);
});

it.each([
  ['interrupted', new TypeError('connection closed'), 'API_ERROR'],
  ['timed out', new DOMException('late', 'TimeoutError'), 'UPSTREAM_TIMEOUT'],
] as const)('does not report a write when OAuth %s', async (_, failure, code) => {
  const send = vi.fn<Fetch>().mockRejectedValueOnce(failure);
  const error = await call(await start(), send);
  expect(send.mock.calls.map(([path]) => path)).toEqual([`${BASE}/oauth/token`]);
  expect(error.error).toBe(code);
  expect(error).not.toHaveProperty('hint');
  expect(error).not.toHaveProperty('retryable');
});

it.each([
  ['missing token', () => Response.json({ expires_in: 7200 })],
  ['empty token', () => Response.json({ access_token: ' ', expires_in: 7200 })],
  ['invalid bearer', () => Response.json({ access_token: 'private\n', expires_in: 7200 })],
  ['expired token', () => Response.json({ access_token: 'private', expires_in: 0 })],
  ['invalid expiry', () => Response.json({ access_token: 'private', expires_in: 'never' })],
  ['incomplete token', () => new Response('{"access_token":"private')],
  ['rejected exchange', () => new Response('private', { status: 401 })],
] as const)('stops before writing on an invalid OAuth response: %s', async (_, reply) => {
  const send = vi.fn<Fetch>().mockResolvedValueOnce(reply());
  const error = await call(await start(), send);
  expect(send.mock.calls.map(([path]) => path)).toEqual([`${BASE}/oauth/token`]);
  expect(error.error).toBe('TOKEN_EXCHANGE_FAILED');
  expect(error).not.toHaveProperty('retryable');
  expect(JSON.stringify(error)).not.toMatch(/private|write outcome/i);
});

it('preserves a timeout while reading the OAuth response', async () => {
  const response = token();
  vi.spyOn(response, 'json').mockRejectedValue(new DOMException('late', 'TimeoutError'));
  const send = vi.fn<Fetch>().mockResolvedValueOnce(response);
  const error = await call(await start(), send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(error.error).toBe('UPSTREAM_TIMEOUT');
  expect(error).not.toHaveProperty('retryable');
});

it('keeps the original hint when Fakturoid rejects a payment', async () => {
  const send = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(token())
    .mockResolvedValueOnce(new Response('locked', { status: 403 }));
  const error = await call(await start(), send, 'fakturoid_create_payment', { id: 1 });
  expect(send).toHaveBeenCalledTimes(2);
  expect(error).toEqual({
    error: 'FORBIDDEN',
    message: 'locked',
    hint: expect.stringContaining('locked document'),
  });
});

it.each([
  ['{"private":"incomplete', 'text/plain'],
  ['incomplete private data', 'application/problem+json; charset=UTF-8'],
  ['  ["private"', 'text/plain'],
] as const)('does not expose malformed rejection data: %s', async (body, type) => {
  const send = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(token())
    .mockResolvedValueOnce(new Response(body, { status: 403, headers: { 'Content-Type': type } }));
  const error = await call(await start(), send);
  expect(error).toEqual({
    error: 'FORBIDDEN',
    message: expect.stringContaining('403'),
    hint: expect.stringContaining('locked document'),
  });
  expect(JSON.stringify(error)).not.toContain('private');
});

it.each(['TimeoutError', 'AbortError'])(
  'keeps HTTP 403 when %s interrupts the rejection body',
  async (reason) => {
    const controller = new AbortController();
    const response = new Response(
      new ReadableStream(
        {
          pull(stream) {
            controller.abort(new DOMException('private', reason));
            stream.error(controller.signal.reason);
          },
        },
        { highWaterMark: 0 },
      ),
      { status: 403 },
    );
    const send = vi.fn<Fetch>().mockResolvedValueOnce(token()).mockResolvedValueOnce(response);
    const error = await call(
      await start(),
      send,
      'fakturoid_create_expense',
      expense,
      controller.signal,
    );
    expect(controller.signal.aborted).toBe(true);
    expect(error).toEqual({
      error: 'FORBIDDEN',
      message: expect.stringContaining('403'),
      hint: expect.stringContaining('locked document'),
    });
    expect(JSON.stringify(error)).not.toContain('private');
  },
);

it('keeps concurrent OAuth and write failures separate on one client', async () => {
  const server = await start();
  let sent!: () => void;
  let release!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    sent = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const login = vi.fn<Fetch>().mockImplementationOnce(async () => {
    await dispatched;
    throw new TypeError('login failed');
  });
  const write = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(token())
    .mockImplementationOnce(async () => {
      sent();
      await released;
      throw new TypeError('response lost');
    });
  const authOnly = call(server, login);
  const pending = call(server, write, 'fakturoid_delete_invoice', { id: 9 });
  const auth = await authOnly.finally(release);
  const deletion = await pending;
  expect(login).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(2);
  expect(auth).toEqual({ error: 'API_ERROR', message: 'login failed' });
  expect(deletion).toMatchObject({ error: 'API_ERROR', retryable: false });
});
