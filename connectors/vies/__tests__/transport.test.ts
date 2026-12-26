import { fileURLToPath } from 'node:url';
import { createConnectorHttpServer } from '@dxheroes/mcp-runtime';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { mcpPackage } from '../src/index.js';

const identity = { name: 'vies-test', version: '1.0.0' };
const name = 'vies_check_vat';
const args = { countryCode: 'CZ', vatNumber: '100' };
const expected = { ...args, requestDate: '2025-01-01T10:00:00Z', valid: true };
async function exercise(client: Client) {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual([name]);
  const padded = { countryCode: ' cz ', vatNumber: ' 100 ' };
  for (const tool of tools) {
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tool.inputSchema.additionalProperties).toBe(false);
    const schema = z.fromJSONSchema(tool.inputSchema as Parameters<typeof z.fromJSONSchema>[0]);
    expect(schema.parse(padded)).toEqual(padded);
    const boundary = { countryCode: '\txi\n', vatNumber: ' 0123456789ab\t' };
    expect(schema.parse(boundary)).toEqual(boundary);
    for (const countryCode of ['c z', 'xı', 'CZE', 'C'])
      expect(schema.safeParse({ ...args, countryCode }).success).toBe(false);
    for (const vatNumber of ['1 00', '1\t00', 'č', ' ', '0123456789abc'])
      expect(schema.safeParse({ ...args, vatNumber }).success).toBe(false);
  }
  const result = await client.callTool({ name, arguments: padded });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toEqual(expected);
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(expected) }]);
  const error = await client.callTool({ name, arguments: { ...args, vatNumber: '301' } });
  expect(error.isError).toBe(true);
  expect(error.structuredContent).toMatchObject({
    code: 'MS_UNAVAILABLE',
    retryable: true,
    retryAfterSeconds: 60,
  });
  expect(error.content).toEqual([{ type: 'text', text: JSON.stringify(error.structuredContent) }]);
  expect(JSON.stringify(error)).not.toContain('private');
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
      expect(String(input)).toBe(
        'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number',
      );
      expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
      if (init?.body === JSON.stringify({ ...args, vatNumber: '200' }))
        return Response.json({ ...expected, vatNumber: '200', valid: false });
      if (init?.body === JSON.stringify({ ...args, vatNumber: '301' }))
        return Response.json({
          actionSucceed: false,
          errorWrappers: [{ error: 'MS_UNAVAILABLE', message: 'private' }],
        });
      expect(init?.body).toBe(JSON.stringify(args));
      return Response.json(expected);
    });
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      return target.origin === url.origin ? localFetch(input, init) : provider(input, init);
    });
    const makeClient = () =>
      new Client(identity, mode === 'auto' ? { versionNegotiation: { mode: 'auto' } } : {});
    const client = makeClient();
    const other = makeClient();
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
      const connect = (target: Client) =>
        target.connect(
          new StreamableHTTPClientTransport(url, {
            requestInit: { headers: { Authorization: 'Bearer synthetic-service' } },
          }),
        );
      await Promise.all([connect(client), connect(other)]);
      expect(client.getNegotiatedProtocolVersion()).toBe(
        mode === 'auto' ? '2026-07-28' : '2025-11-25',
      );
      const [second] = await Promise.all([
        other.callTool({ name, arguments: { ...args, vatNumber: '200' } }),
        exercise(client),
      ]);
      expect(second.structuredContent).toEqual({ ...expected, vatNumber: '200', valid: false });
      expect(provider).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(provider.mock.calls)).not.toContain('synthetic-service');
    } finally {
      await Promise.all([client.close(), other.close()]);
      vi.unstubAllGlobals();
      await runtime.close();
    }
  },
);

it('serves checks over Node stdio with no provider credentials', async () => {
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
