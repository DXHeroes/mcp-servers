import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createConnectorHttpServer } from '@dxheroes/mcp-runtime';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it, vi } from 'vitest';
import { mcpPackage } from '../src/index.js';

const period = { name: 'fio_get_period', arguments: { from: '2025-01-03', to: '2025-01-04' } };
const statement = { name: 'fio_get_statement', arguments: { year: 2025, id: 7 } };
const service = { Authorization: 'Bearer synthetic-service' };
const identity = { name: 'fio-test', version: '1.0.0' };
function safe(value: unknown) {
  const output = JSON.stringify(value);
  expect(/([a-z])\1{63}|fioapi\.fio\.cz|synthetic-service|private-bank-data/.test(output)).toBe(
    false,
  );
}
async function exercise(client: Client, tool: typeof period | typeof statement, currency: string) {
  const definition = await client.listTools();
  safe(definition);
  expect(definition.tools.map((t) => t.name)).toEqual([period.name, statement.name]);
  for (const t of definition.tools) {
    expect(t.inputSchema.additionalProperties).toBe(false);
    expect(t.description).toContain('With summaryOnly: true, omit limit and cursor.');
    expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  }
  const result = await client.callTool(tool);
  safe(result);
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    currency,
    openingBalance: '-0.00',
    totalCount: 1,
    transactions: [{ id: '9007199254740993', amount: '-10.50' }],
  });
  expect(result.content).toEqual([
    { type: 'text', text: JSON.stringify(result.structuredContent) },
  ]);
  const blocked = await client.callTool(tool);
  safe(blocked);
  expect(blocked.isError).toBe(true);
  expect(blocked.structuredContent).toMatchObject({ code: 'RATE_LIMITED' });
}

it.each(['auto', 'legacy'] as const)(
  'isolates personal and shared Fio credentials over HTTP (%s)',
  async (mode) => {
    const [a, b, shared] = (mode === 'auto' ? ['a', 'b', 'c'] : ['d', 'e', 'f']).map((c) =>
      c.repeat(64),
    ) as [string, string, string];
    const runtime = createConnectorHttpServer(mcpPackage, {
      host: '127.0.0.1',
      port: 0,
      allowedHosts: ['127.0.0.1'],
      allowedOrigins: [],
      accessToken: 'synthetic-service',
      sharedCredential: shared,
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
    let sent = 0;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : String(input));
      if (target.origin === url.origin) return localFetch(input, init);
      sent++;
      const account = target.pathname.split('/')[4];
      const currency =
        account === a ? 'CZK' : account === b ? 'EUR' : account === shared ? 'USD' : null;
      if (
        !currency ||
        target.origin !== 'https://fioapi.fio.cz' ||
        init?.redirect !== 'error' ||
        init.method !== 'GET'
      )
        throw new Error('Unexpected request');
      return new Response(
        readFileSync(new URL('./statement.json.txt', import.meta.url), 'utf8').replaceAll(
          'CZK',
          currency,
        ),
      );
    });
    try {
      for (const [headers, status] of [
        [{}, 401],
        [{ ...service, 'X-MCP-Credential-Mode': 'per_user' }, 400],
      ] as const) {
        const response = await fetch(url, { method: 'POST', headers, body: '{}' });
        expect(response.status).toBe(status);
        safe(await response.text());
      }
      expect(sent).toBe(0);
      for (const [key, tool, currency] of [
        [a, period, 'CZK'],
        [b, statement, 'EUR'],
        [undefined, period, 'USD'],
      ] as const) {
        const client = new Client(
          identity,
          mode === 'auto' ? { versionNegotiation: { mode: 'auto' } } : {},
        );
        const headers = {
          ...service,
          ...(key
            ? {
                'X-MCP-Credential-Mode': 'per_user',
                'X-MCP-Upstream-Credential': Buffer.from(key).toString('base64url'),
              }
            : {}),
        };
        try {
          await client.connect(
            new StreamableHTTPClientTransport(url, { requestInit: { headers } }),
          );
          expect(client.getNegotiatedProtocolVersion()).toBe(
            mode === 'auto' ? '2026-07-28' : '2025-11-25',
          );
          await exercise(client, tool, currency);
        } finally {
          await client.close();
        }
      }
      expect(sent).toBe(3);
    } finally {
      vi.unstubAllGlobals();
      await runtime.close();
    }
  },
);

for (const tool of [period, statement]) {
  it.each(['success', 'failure'])(`${tool.name} via the Node CLI: %s`, async (scenario) => {
    const client = new Client(identity);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        fileURLToPath(new URL('./provider.mjs', import.meta.url)),
        fileURLToPath(new URL('../dist/cli.js', import.meta.url)),
        '--stdio',
      ],
      env: { MCP_UPSTREAM_CREDENTIAL: 'g'.repeat(64), FIO_FIXTURE: scenario },
      stderr: 'pipe',
    });
    let diagnostics = '';
    const protocolErrors: string[] = [];
    client.onerror = (error) => protocolErrors.push(String(error));
    transport.stderr?.on('data', (chunk) => {
      diagnostics += chunk.toString();
    });
    try {
      await client.connect(transport);
      if (scenario === 'success') await exercise(client, tool, 'CZK');
      else {
        const result = await client.callTool(tool);
        safe(result);
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ code: 'READ_FAILED' });
      }
    } finally {
      await client.close();
    }
    safe([diagnostics, protocolErrors]);
    expect(protocolErrors.length).toBe(0);
    expect(diagnostics.length).toBe(0);
  });
}
