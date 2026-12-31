import { withToolCallDeadline } from '@dxheroes/mcp-kit';
import { runConnectorCli } from '../dist/index.js';

const phase = process.argv[2];
if (phase === 'leak' || phase === 'stuck') {
  // Keep the real process/pipe lifecycle while compressing only the shutdown backstop.
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 10000 ? 250 : ms, ...args);
}
const pending = Promise.withResolvers();
const connector = {
  async initialize() {
    if (phase === 'initialize' || phase === 'SIGTERM') {
      console.error('starting');
      await pending.promise;
      console.error('initialized');
    }
  },
  async listTools() {
    return [];
  },
  async callTool() {
    const caller = new AbortController();
    const reason = new Error('cancelled');
    try {
      await withToolCallDeadline(
        1000,
        async () => {
          caller.abort(reason);
          await pending.promise;
          console.error('finished');
        },
        { signal: caller.signal },
      );
    } catch (error) {
      if (error !== reason) throw error;
    }
    if (phase === 'destroy') setImmediate(() => process.stdin.destroy());
    if (phase === 'output')
      setImmediate(() => process.stdout.emit('error', new Error('broken pipe')));
    return { content: [{ type: 'text', text: 'cancelled' }] };
  },
  async close() {
    console.error('closed');
    if (phase === 'leak') setInterval(() => {}, 1000);
    if (phase === 'stuck') await new Promise(() => {});
    if (phase === 'failure') throw new Error('private cleanup details');
  },
};

await runConnectorCli(
  { metadata: { id: 'fixture', version: '1' }, createServer: () => connector },
  ['--stdio'],
);
function finish() {
  if (phase === 'signal') process.emit('SIGTERM', 'SIGTERM');
  if (phase === 'unref') setTimeout(pending.resolve, 50).unref();
  else setImmediate(pending.resolve);
}
if (phase === 'destroy') process.stdin.once('close', finish);
else if (phase === 'oversize') process.stdin.once('pause', finish);
else if (phase === 'output') process.stdout.once('error', finish);
else if (phase === 'terminate') process.once('SIGTERM', finish);
else if (phase === 'SIGTERM' || phase === 'SIGINT') {
  // Deliver the second signal only after the first handler has started cleanup.
  process.once(phase, () => {
    process.kill(process.pid, phase);
    setImmediate(pending.resolve);
  });
} else process.stdin.once('end', finish);
