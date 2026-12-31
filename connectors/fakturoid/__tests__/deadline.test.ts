import { afterEach, expect, it, vi } from 'vitest';
import { FakturoidMcpServer } from '../src/server.js';
import {
  API_KEY,
  mockFetch,
  restoreGlobals,
  setupTransport,
  tokenResponse,
} from './client.helpers.js';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}));

afterEach(restoreGlobals);

it('discards queued responses when a test exits before fetching', async () => {
  setupTransport();
  mockFetch.mockResolvedValueOnce('unused');
  restoreGlobals();
  expect(await mockFetch()).toBeUndefined();
});

it.each([
  ['fakturoid_get_account', {}, 'GET'],
  ['fakturoid_delete_invoice', { id: 42 }, 'DELETE'],
] as const)('reports a deadline failure for %s', async (tool, args, method) => {
  setupTransport();
  const server = new FakturoidMcpServer({
    apiKey: API_KEY,
    headerName: 'Authorization',
    headerValue: 'Bearer test-token',
  });
  await server.initialize();
  mockFetch.mockResolvedValueOnce(tokenResponse()).mockImplementationOnce(
    (_url, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        const signal = init.signal;
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  const pending = server.callTool(tool, args);
  await vi.advanceTimersByTimeAsync(19_999);
  expect(mockFetch).toHaveBeenCalledTimes(2);
  const request = mockFetch.mock.calls[1]?.[1];
  expect(request.method).toBe(method);
  expect(request.signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const result = (await pending) as { isError: boolean; content: [{ text: string }] };
  expect(request.signal.aborted).toBe(true);
  expect(result.isError).toBe(true);
  const error = JSON.parse(result.content[0].text);
  expect(error.error).toBe('UPSTREAM_TIMEOUT');
  if (method === 'DELETE') {
    expect(error.retryable).toBe(false);
    expect(error.hint).toMatch(/unknown.*do not retry automatically.*every possible.*account/i);
  } else {
    expect(error).not.toHaveProperty('hint');
  }
  expect(mockFetch).toHaveBeenCalledTimes(2);
});
