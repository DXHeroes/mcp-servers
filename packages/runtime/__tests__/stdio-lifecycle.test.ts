import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./stdio-lifecycle.mjs', import.meta.url));

const phases = [
  'initialize',
  'tool',
  'signal',
  'terminate',
  'SIGTERM',
  'SIGINT',
  'destroy',
  'output',
  'unref',
  'failure',
  'oversize',
  'leak',
  'stuck',
];
for (const era of ['2025-11-25', '2026-07-28']) {
  it.each(phases)(`${era}: stdio waits for cleanup and closes once (%s)`, async (phase) => {
    const child = spawn(process.execPath, [fixture, phase], {
      env: {},
      timeout: 4000,
      killSignal: 'SIGKILL',
    });
    const exit = once(child, 'close');
    const diagnostics: string[] = [];
    const errors = createInterface({ input: child.stderr });
    errors.on('line', (line) => diagnostics.push(line));
    const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function response() {
      const line = await output.next();
      if (line.done) throw new Error('Missing stdio response');
      return JSON.parse(line.value);
    }
    const send = (method: string, id: number, params: object) =>
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, id, params })}\n`);
    try {
      const clientInfo = { name: 'test', version: '1' };
      const legacy = era === '2025-11-25';
      const envelope = legacy
        ? {}
        : {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': era,
              'io.modelcontextprotocol/clientInfo': clientInfo,
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          };
      if (legacy) send('initialize', 1, { protocolVersion: era, capabilities: {}, clientInfo });
      else send('server/discover', 1, envelope);
      const initializing = phase === 'initialize' || phase === 'SIGTERM';
      if (initializing) {
        expect(await once(errors, 'line')).toEqual(['starting']);
      } else {
        expect(await response()).toMatchObject({
          id: 1,
          result: legacy ? { protocolVersion: era } : { supportedVersions: [era] },
        });
        if (legacy) child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
        send('tools/call', 2, { name: 'fixture', ...envelope });
        expect(await response()).toMatchObject({
          id: 2,
          result: { content: [{ text: 'cancelled' }] },
        });
      }
      if (phase === 'terminate') child.kill('SIGTERM');
      else if (phase === 'SIGTERM' || phase === 'SIGINT') child.kill(phase);
      else if (phase === 'oversize') child.stdin.write(Buffer.alloc(10 * 1024 * 1024 + 1, 97));
      else if (!['destroy', 'output'].includes(phase)) child.stdin.end();
      expect(await exit).toEqual([['failure', 'leak', 'stuck'].includes(phase) ? 1 : 0, null]);
      expect(diagnostics).toEqual(
        initializing
          ? ['starting', 'initialized', 'closed']
          : ['finished', 'closed', ...(phase === 'failure' ? ['MCP runtime shutdown failed'] : [])],
      );
      expect((await output.next()).done).toBe(true);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exit;
    }
  });
}
