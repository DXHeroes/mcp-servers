import { once } from 'node:events';
import { createServer } from 'node:http';
import type { ToolCallContext } from '@dxheroes/mcp-kit';
import { afterEach, expect, it, vi } from 'vitest';
import { FlexiMcpServer } from '../src/server.js';

const company = 'https://flexi.test/c/sample';
type Fetch = NonNullable<ToolCallContext['safeFetch']>;

afterEach(() => vi.unstubAllEnvs());

async function call(
  safeFetch: Fetch,
  name: string,
  args: unknown,
  signal = new AbortController().signal,
) {
  const server = new FlexiMcpServer({
    apiKey: `${company}|tester:fixture`,
    headerName: 'Authorization',
    headerValue: 'Basic fixture',
  });
  await server.initialize();
  const result = (await server.callTool(name, args, { signal, safeFetch })) as {
    isError: boolean;
    content: [{ text: string }];
  };
  expect(result.isError).toBe(true);
  return JSON.parse(result.content[0].text);
}

const invoice = { firma: 'code:TEST', cisDosle: 'F-1', cisObj: 'O-2' };
const create = 'flexi_create_received_invoice';

it.each([
  [
    'lost response',
    async () => {
      throw new TypeError('connection closed');
    },
  ],
  ['partial JSON', async () => new Response('{"private":"incomplete')],
  ['partial content', async () => new Response('{"private":42}', { status: 206 })],
  ['mixed status', async () => new Response(null, { status: 207 })],
  ['upstream timeout', async () => new Response(null, { status: 408 })],
  ['client closed request', async () => new Response(null, { status: 499 })],
  ['proxy error', async () => new Response('private', { status: 503 })],
] as const)('warns after a single invoice POST: %s', async (_, reply) => {
  const send = vi.fn<Fetch>().mockImplementationOnce(reply);
  const error = await call(send, create, invoice);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    `${company}/faktura-prijata.json`,
    expect.objectContaining({ method: 'POST', maxRedirects: 0 }),
  );
  expect(error).toMatchObject({
    error: 'API_ERROR',
    retryable: false,
    hint: expect.stringMatching(/unknown.*do not retry automatically.*every possible.*account/i),
  });
  expect(JSON.stringify(error)).not.toContain('private');
});

it.each([
  ['truncated JSON', () => new Response('{"private":"incomplete')],
  ['pending deletion', () => new Response(null, { status: 202 })],
  [
    'negative confirmation',
    () => Response.json({ winstrom: { success: 'false', message: 'private' } }),
  ],
] as const)('never reports a deletion as applied on %s', async (_, reply) => {
  const send = vi.fn<Fetch>().mockResolvedValueOnce(reply());
  const error = await call(send, 'flexi_delete_record', { evidence: 'adresar', id: 2 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(error.retryable).toBe(false);
  expect(JSON.stringify(error)).not.toContain('private');
});

it('keeps the company-scoped creator error code and warns on missing confirmation', async () => {
  vi.stubEnv('FLEXI_INVOICE_CREATOR_COMPANY_URL', company);
  const send = vi.fn<Fetch>().mockResolvedValueOnce(Response.json({ private: 'private' }));
  const error = await call(send, create, { ...invoice, typDokl: 'code:TEST', id: 'ext:test:one' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(error).toMatchObject({ error: 'UNCONFIRMED_WRITE', retryable: false });
  expect(JSON.stringify(error)).not.toContain('private');
});

it.each([421, 503])('treats a company-scoped HTTP %i as an unconfirmed write', async (status) => {
  vi.stubEnv('FLEXI_INVOICE_CREATOR_COMPANY_URL', company);
  const send = vi.fn<Fetch>().mockResolvedValueOnce(new Response('private', { status }));
  const error = await call(send, create, { ...invoice, typDokl: 'code:TEST', id: 'ext:test:one' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(error).toMatchObject({
    error: 'API_ERROR',
    retryable: false,
    hint: expect.stringMatching(/unknown.*do not retry automatically.*every possible.*account/i),
  });
  expect(JSON.stringify(error)).not.toContain('private');
});

it('keeps provider rejections and failed reads distinct from unconfirmed writes', async () => {
  const send = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(new Response('locked', { status: 400 }))
    .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
  expect(await call(send, create, invoice)).toEqual({ error: 'BAD_REQUEST', message: 'locked' });
  expect(await call(send, 'flexi_list_contacts', {})).toEqual({
    error: 'API_ERROR',
    message: 'unavailable',
  });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([
  ['{"private":"incomplete', 'text/plain'],
  ['private data', 'application/json'],
  ['  "private', 'text/plain'],
] as const)('does not expose malformed rejection data: %s', async (body, type) => {
  const response = new Response(body, { status: 400, headers: { 'Content-Type': type } });
  const error = await call(async () => response, create, invoice);
  expect(error).toEqual({ error: 'BAD_REQUEST', message: expect.stringContaining('400') });
  expect(JSON.stringify(error)).not.toContain('private');
});

it('keeps the Flexi rejection message separate from the rest of the response', async () => {
  const response = Response.json(
    { winstrom: { message: 'locked', invoice: 'private' } },
    { status: 400 },
  );
  expect(await call(async () => response, create, invoice)).toEqual({
    error: 'BAD_REQUEST',
    message: 'locked',
  });
});

it.each(['TimeoutError', 'AbortError'])(
  'keeps HTTP 400 when %s interrupts the rejection body',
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
      { status: 400 },
    );
    const error = await call(async () => response, create, invoice, controller.signal);
    expect(controller.signal.aborted).toBe(true);
    expect(error).toEqual({ error: 'BAD_REQUEST', message: expect.stringContaining('400') });
    expect(JSON.stringify(error)).not.toContain('private');
  },
);

it.each(['TimeoutError', 'AbortError'])(
  'keeps the company-scoped rejection when %s occurs while discarding its body',
  async (reason) => {
    vi.stubEnv('FLEXI_INVOICE_CREATOR_COMPANY_URL', company);
    const controller = new AbortController();
    const pull = vi.fn();
    const response = new Response(
      new ReadableStream(
        {
          pull,
          cancel() {
            controller.abort(new DOMException('private', reason));
          },
        },
        { highWaterMark: 0 },
      ),
      { status: 400 },
    );
    const send = vi.fn<Fetch>().mockResolvedValueOnce(response);
    const args = { ...invoice, typDokl: 'code:TEST', id: 'ext:test:one' };
    const error = await call(send, create, args, controller.signal);
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.signal.aborted).toBe(true);
    expect(pull).not.toHaveBeenCalled();
    expect(error).toEqual({
      error: 'BAD_REQUEST',
      message: 'Flexi invoice request returned HTTP 400',
    });
  },
);

it('distinguishes cancellation before and during a delete', async () => {
  const controller = new AbortController();
  const send = vi.fn<Fetch>(async () => {
    controller.abort();
    throw controller.signal.reason;
  });
  const remove = (signal: AbortSignal) =>
    call(send, 'flexi_delete_record', { evidence: 'adresar', id: 2 }, signal);
  expect(await remove(AbortSignal.abort())).not.toHaveProperty('hint');
  expect(send).not.toHaveBeenCalled();
  expect(await remove(controller.signal)).toMatchObject({ error: 'API_ERROR', retryable: false });
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(['disconnect', 'redirect'] as const)(
  'does not repeat an accepted invoice after a %s',
  async (failure) => {
    vi.stubEnv('MCP_ALLOW_PRIVATE_NETWORK_TARGETS', 'true');
    const receipts: unknown[] = [];
    const upstream = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      receipts.push([req.method, req.url, body]);
      if (failure === 'disconnect') res.destroy();
      else if (req.url === '/repeat') res.writeHead(204).end();
      else res.writeHead(307, { location: '/repeat' }).end();
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    try {
      const address = upstream.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture address');
      const server = new FlexiMcpServer({
        apiKey: `http://127.0.0.1:${address.port}/c/sample|tester:fixture`,
        headerName: 'Authorization',
        headerValue: 'Basic fixture',
      });
      await server.initialize();
      const result = await server.callTool(create, invoice);
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toEqual([
        'POST',
        '/c/sample/faktura-prijata.json',
        JSON.stringify({ winstrom: { 'faktura-prijata': invoice } }),
      ]);
      expect(result).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining('"retryable":false') }],
      });
    } finally {
      upstream.close();
      upstream.closeAllConnections();
      await once(upstream, 'close');
    }
  },
);
