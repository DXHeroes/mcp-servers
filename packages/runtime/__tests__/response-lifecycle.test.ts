import { setImmediate as turn } from 'node:timers/promises';
import type { McpPackage } from '@dxheroes/mcp-kit';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createAdapter } from '../src/adapter.js';

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '203.0.113.10', family: 4 }],
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const company = 'https://203.0.113.10/c/demo';
const flexi = `${company}|fixture:synthetic`;
const cases = [
  ['cnb', 'cnb_get_rates', 200, {}, undefined],
  ['cnb', 'cnb_get_rates', 503, {}, undefined],
  ['fio', 'fio_get_statement', 200, { year: 2026, id: 1 }, 'a'.repeat(64)],
  ['fio', 'fio_get_statement', 503, { year: 2026, id: 1 }, 'b'.repeat(64)],
  ['vies', 'vies_check_vat', 200, { countryCode: 'CZ', vatNumber: '100' }, undefined],
  ['vies', 'vies_check_vat', 503, { countryCode: 'CZ', vatNumber: '100' }, undefined],
  ['google', 'tasks_list_tasklists', 200, {}, 'fixture'],
  ['slack', 'slack_list_conversations', 200, {}, 'xoxp-fixture'],
  ['abra-flexi', 'flexi_list_issued_invoices', 503, {}, flexi],
  ['abra-flexi', 'flexi_delete_record', 503, { evidence: 'adresar', id: 1 }, flexi],
  ['abra-flexi', 'flexi_list_contacts', 302, {}, flexi],
  ['fakturoid', 'fakturoid_delete_subject', 503, { id: 1 }, 'fixture:client:synthetic'],
] as const;

it.each(cases)(
  '%s: %s waits for stream cleanup before closing (HTTP %i)',
  async (id, name, status, args, apiKey) => {
    if (name === 'flexi_list_issued_invoices')
      vi.stubEnv('FLEXI_INVOICE_READER_COMPANY_URL', company);
    const { mcpPackage } = (await import(
      new URL(`../../../connectors/${id}/dist/index.js`, import.meta.url).href
    )) as { mcpPackage: McpPackage };
    const connector = mcpPackage.createServer(
      apiKey ? { apiKey, headerName: 'Authorization', headerValue: apiKey } : null,
    );
    const adapter = createAdapter(mcpPackage, connector, {
      totalTimeoutMs: 2000,
      idleTimeoutMs: 100,
    });
    const client = new Client({ name: 'stream', version: '1' });
    const [down, up] = InMemoryTransport.createLinkedPair();
    const events: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const response = new Response(
      new ReadableStream({
        async cancel() {
          events.push('cancelling');
          await held;
          events.push('finished');
          throw new Error('private cancellation failure');
        },
      }),
      { status, headers: status === 302 ? { location: '/next' } : {} },
    );
    let requests = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).endsWith('/oauth/token'))
        return Response.json({ access_token: 'fixture', expires_in: 3600 });
      if (++requests === 1) return response;
      return Response.json({ winstrom: { adresar: [] } });
    });
    try {
      await connector.initialize();
      await adapter.connect(up);
      await client.connect(down);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      const call = client.callTool({ name, arguments: args });
      if (status === 200) {
        const timeout = expect(call).rejects.toThrow(/deadline/);
        await vi.advanceTimersByTimeAsync(0);
        expect(response.body?.locked).toBe(true);
        await vi.advanceTimersByTimeAsync(100);
        await timeout;
      } else {
        const reply = await call;
        if (status === 302) expect(reply.isError).not.toBe(true);
        else expect(reply.isError).toBe(true);
        if (name.includes('_delete_')) expect(JSON.stringify(reply)).toContain('Do not retry');
      }
      const closing = adapter.drainOperations().then(() => events.push('drained'));
      await turn();
      expect(requests).toBe(status === 302 ? 2 : 1);
      expect([...events]).toEqual(['cancelling']);
      release();
      await closing;
      expect(events).toEqual(['cancelling', 'finished', 'drained']);
    } finally {
      release();
      vi.useRealTimers();
      await client.close();
      await adapter.close();
      await adapter.drainOperations();
      await connector.close();
    }
  },
);
