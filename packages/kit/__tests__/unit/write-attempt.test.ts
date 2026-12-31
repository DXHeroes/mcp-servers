import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { WriteAttempt, withToolCallContext } from '../../src/index.js';

const document = JSON.stringify({ note: 'Příjem 10 €' });

it.each([
  ['POST', document],
  ['PATCH', document],
  ['PUT', document],
  ['DELETE', undefined],
  ['POST', undefined],
] as const)(
  'sends %s with body %s once even when the server returns HTTP 421',
  async (method, body) => {
    const receipts: unknown[] = [];
    const upstream = createServer(async (req, res) => {
      req.setEncoding('utf8');
      let text = '';
      for await (const chunk of req) text += chunk;
      receipts.push([req.method, text, Number(req.headers['content-length'] ?? 0)]);
      res.writeHead(421).end();
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    try {
      const address = upstream.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture address');
      const url = `http://127.0.0.1:${address.port}/invoices/42`;
      const attempt = new WriteAttempt();
      const response = await attempt.run(() =>
        WriteAttempt.fetch(url, { method, headers: {}, body, allowPrivate: true }),
      );
      await response.text();
      expect(response.status).toBe(421);
      expect(receipts).toEqual([[method, body ?? '', Buffer.byteLength(body ?? '')]]);
      const result = attempt.failureResult(false, { status: 421, code: 'API_ERROR' });
      expect(result?.isError).toBe(true);
      expect(JSON.parse(result?.content[0]?.text ?? '{}')).toMatchObject({ retryable: false });
    } finally {
      upstream.close();
      upstream.closeAllConnections();
      await once(upstream, 'close');
    }
  },
);

it('does not count a write blocked by local address validation', async () => {
  const attempt = new WriteAttempt();
  await expect(
    attempt.run(() => WriteAttempt.fetch('http://127.0.0.1/', { method: 'DELETE', headers: {} })),
  ).rejects.toThrow(/Request blocked/);
  expect(attempt.failureResult(false)).toBeUndefined();
});

it('disables connection reuse and redirects even for a hosted, bodyless DELETE', async () => {
  const host = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  const signal = new AbortController().signal;
  const url = 'https://service.test/42';
  await withToolCallContext({ signal, safeFetch: host }, () =>
    WriteAttempt.fetch(url, { method: 'DELETE', allowPrivate: false }),
  );
  expect(host).toHaveBeenCalledExactlyOnceWith(
    url,
    expect.objectContaining({
      signal,
      method: 'DELETE',
      body: expect.any(ReadableStream),
      keepalive: false,
      maxRedirects: 0,
      allowPrivate: false,
    }),
  );
});

it.each(['PUT', 'DELETE'])(
  'Bun sends one empty %s when a warm connection loses the reply',
  async (method) => {
    const receipts: string[] = [];
    const upstream = createServer(async (req, res) => {
      receipts.push(req.method ?? '');
      req.resume();
      await once(req, 'end');
      if (req.method === 'GET') res.end('ready');
      else res.destroy();
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    try {
      const address = upstream.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture address');
      // Vitest runs in Node. Exercise Bun's own HTTP connection pool in a child process.
      const script = `
      import assert from 'node:assert/strict';
      import { WriteAttempt } from './src/utils/write-attempt.ts';
      const url = 'http://127.0.0.1:${address.port}/invoices/42';
      for (let i = 0; i < 2; i++) assert.equal(await (await fetch(url)).text(), 'ready');
      await assert.rejects(WriteAttempt.fetch(url, { method: '${method}', allowPrivate: true }));
    `;
      await promisify(execFile)('bun', ['--no-install', '-e', script], {
        cwd: new URL('../../', import.meta.url),
        timeout: 4000,
        env: { PATH: process.env.PATH },
      });
      expect(receipts).toEqual(['GET', 'GET', method]);
    } finally {
      upstream.close();
      upstream.closeAllConnections();
      await once(upstream, 'close');
    }
  },
);

it('does not count a request cancelled before handoff to the host', async () => {
  const host = vi.fn();
  const attempt = new WriteAttempt();
  await expect(
    withToolCallContext({ signal: new AbortController().signal, safeFetch: host }, () =>
      attempt.run(() =>
        WriteAttempt.fetch('https://service.test/', {
          method: 'DELETE',
          headers: {},
          signal: AbortSignal.abort(),
        }),
      ),
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(host).not.toHaveBeenCalled();
  expect(attempt.failureResult(false)).toBeUndefined();
});
