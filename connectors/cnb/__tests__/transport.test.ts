import { fileURLToPath } from 'node:url';
import { createConnectorHttpServer } from '@dxheroes/mcp-runtime';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it, vi } from 'vitest';
import { mcpPackage } from '../src/index.js';

const identity = { name: 'cnb-test', version: '1.0.0' };
const date = '2025-01-05';
const dates = { requestedDate: date, validFor: '2025-01-03' };
const cases = [
  {
    name: 'cnb_get_rates',
    args: { date },
    expected: { ...dates, rates: [{ currencyCode: 'PHP', amount: 100, rate: '42.045' }] },
  },
  {
    name: 'cnb_convert_to_czk',
    args: { date, currency: 'php', amount: '200' },
    expected: {
      ...dates,
      currency: 'PHP',
      amount: '200',
      rate: '42.045',
      rateAmount: 100,
      amountCzk: '84.09',
    },
  },
];
async function exercise(client: Client) {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(cases.map((t) => t.name));
  for (const tool of tools) {
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(tool.description).toMatch(/validFor.*date the rate applies to/);
    if (tool.name === 'cnb_get_rates') {
      expect(tool.description).toContain('CZK for the number of units in amount');
      expect(tool.description).toContain('rate / amount');
    } else {
      expect(tool.description).toContain('amount * rate / rateAmount');
      expect(tool.description).toContain('two decimal places, with ties away from zero');
    }
  }
  for (const { name, args, expected } of cases) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual(expected);
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(expected) }]);
    const error = await client.callTool({ name, arguments: { ...args, date: '2025-01-06' } });
    expect(error.isError).toBe(true);
    expect(error.structuredContent).toMatchObject({
      code: 'UPSTREAM_UNAVAILABLE',
      retryable: true,
      retryAfterSeconds: 60,
    });
    expect(error.content).toEqual([
      { type: 'text', text: JSON.stringify(error.structuredContent) },
    ]);
    expect(JSON.stringify(error)).not.toContain('private');
  }
}
it.each(['auto', 'legacy'] as const)(
  'requires only service authorization over HTTP (%s)',
  async (mode) => {
    const runtime = createConnectorHttpServer(mcpPackage, {
      host: '127.0.0.1',
      port: 0,
      allowedHosts: ['127.0.0.1'],
      allowedOrigins: [],
      accessToken: 'synthetic-service',
      localTestMode: false,
      maxBodyBytes: 2097152,
      totalTimeoutMs: 4000,
      idleTimeoutMs: 4000,
    });
    await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const url = new URL(
      `http://127.0.0.1:${(runtime.server.address() as { port: number }).port}/mcp`,
    );
    const localFetch = globalThis.fetch;
    const provider = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.headers) throw new Error('Unexpected upstream headers');
      if (String(input).includes('2025-01-06')) return new Response('private', { status: 503 });
      return Response.json({
        rates: [{ validFor: '2025-01-03', currencyCode: 'PHP', amount: 100, rate: 42.045 }],
      });
    });
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      return target.origin === url.origin ? localFetch(input, init) : provider(input, init);
    });
    const client = new Client(
      identity,
      mode === 'auto' ? { versionNegotiation: { mode: 'auto' } } : {},
    );
    try {
      for (const authorization of ['', 'Bearer wrong']) {
        const response = await fetch(url, {
          method: 'POST',
          headers: authorization ? { Authorization: authorization } : {},
          body: '{}',
        });
        expect(response.status).toBe(401);
      }
      expect(provider).not.toHaveBeenCalled();
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { Authorization: 'Bearer synthetic-service' } },
        }),
      );
      expect(client.getNegotiatedProtocolVersion()).toBe(
        mode === 'auto' ? '2026-07-28' : '2025-11-25',
      );
      await exercise(client);
      expect(provider).toHaveBeenCalledTimes(4);
      expect(JSON.stringify(provider.mock.calls)).not.toContain('synthetic-service');
    } finally {
      await client.close();
      vi.unstubAllGlobals();
      await runtime.close();
    }
  },
);

it('serves both tools over Node stdio with no provider credentials', async () => {
  const client = new Client(identity);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import',
      fileURLToPath(new URL('./provider.mjs', import.meta.url)),
      fileURLToPath(new URL('../dist/cli.js', import.meta.url)),
      '--stdio',
    ],
    env: {},
    stderr: 'pipe',
  });
  let diagnostics = '';
  transport.stderr?.on('data', (chunk) => {
    diagnostics += chunk.toString();
  });
  const errors: Error[] = [];
  client.onerror = (error) => errors.push(error);
  try {
    await client.connect(transport);
    await exercise(client);
  } finally {
    await client.close();
  }
  expect(diagnostics).toBe('');
  expect(errors).toEqual([]);
});
