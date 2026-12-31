import { request } from 'node:http';
import { setImmediate as turn } from 'node:timers/promises';
import { type McpPackage, McpServer, type ToolCallContext } from '@dxheroes/mcp-kit';
import {
  Client,
  InMemoryTransport,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createAdapter } from '../src/adapter.js';
import { loadConfig } from '../src/config.js';
import { createConnectorHttpServer } from '../src/http.js';
import { requestBudget } from '../src/lifecycle.js';

function latch() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release };
}
class Fixture extends McpServer {
  async initialize() {}
  async listTools() {
    return [];
  }
  async callTool(_name: string, _args: unknown, _call?: ToolCallContext): Promise<unknown> {
    return { content: [{ type: 'text', text: 'done' }] };
  }
  async listResources() {
    return [];
  }
  async readResource() {
    throw new Error('No resources');
  }
}
const pkg: McpPackage = {
  metadata: {
    id: 'fixture',
    name: 'Fixture',
    description: 'Lifecycle',
    version: '1',
    requiresApiKey: false,
  },
  createServer: () => new Fixture(),
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(['before', 'during'])(
  'preserves the caller’s reason when aborted %s the request',
  (when) => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const reason = new Error('session ended');
    if (when === 'before') caller.abort(reason);
    const budget = requestBudget(caller.signal, 1000, 100);
    if (when === 'during') caller.abort(reason);
    budget.dispose();
    expect(budget.signal.reason).toBe(reason);
    budget.progress();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it.each(['start', 'progress', 'finish'])(
  'enforces expiry before delayed timers run (%s)',
  async (step) => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const budget = requestBudget(new AbortController().signal, 200, 100);
    const invoke = vi.fn(async () => {
      if (step === 'finish') {
        now.mockReturnValue(90);
        budget.progress();
        now.mockReturnValue(170);
        budget.progress();
        now.mockReturnValue(200);
      } else {
        now.mockReturnValue(100);
        budget.progress();
      }
      return 'late';
    });
    try {
      if (step === 'start') now.mockReturnValue(101);
      await expect(budget.run(invoke)).rejects.toThrow(/deadline/);
      expect(invoke).toHaveBeenCalledTimes(step === 'start' ? 0 : 1);
      expect(budget.signal.aborted).toBe(true);
    } finally {
      budget.dispose();
    }
  },
);

it.each([
  ['idle', 'resolve'],
  ['idle', 'reject'],
  ['total', 'resolve'],
  ['total', 'reject'],
] as const)('answers on %s expiry but drains a late %s', async (deadline, outcome) => {
  const connector = new Fixture();
  const adapter = createAdapter(pkg, connector, {
    totalTimeoutMs: deadline === 'total' ? 100 : 2000,
    idleTimeoutMs: deadline === 'total' ? 75 : 100,
  });
  const client = new Client({ name: 'lifetime', version: '1' });
  const [down, up] = InMemoryTransport.createLinkedPair();
  const started = latch();
  const finish = latch();
  const cancelled = latch();
  const heartbeat = latch();
  const operation = vi
    .spyOn(connector, 'callTool')
    .mockImplementation(async (_name, _args, call) => {
      call?.signal.addEventListener('abort', cancelled.release, { once: true });
      started.release();
      await heartbeat.ready;
      if (deadline === 'total') await call?.onProgress?.();
      await finish.ready;
      if (outcome === 'reject') throw new Error('late private failure');
      return { content: [{ type: 'text', text: 'late success' }] };
    });
  try {
    await adapter.connect(up);
    await client.connect(down);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const responses: unknown[] = [];
    const progress = vi.fn();
    const result = client.callTool({ name: 'stall' }, { onprogress: progress }).then(
      (value) => responses.push(value),
      (error) => responses.push(error),
    );
    await started.ready;
    await vi.advanceTimersByTimeAsync(50);
    heartbeat.release();
    await vi.advanceTimersByTimeAsync(49);
    expect(progress).toHaveBeenCalledTimes(deadline === 'total' ? 1 : 0);
    expect(responses).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await cancelled.ready;
    const drained = vi.fn();
    const closing = adapter.drainOperations().then(drained);
    await turn();
    expect([...responses]).toEqual([
      expect.objectContaining({ message: expect.stringMatching(/deadline/i) }),
    ]);
    expect(drained).not.toHaveBeenCalled();
    finish.release();
    await Promise.all([closing, result]);
    expect(responses).toHaveLength(1);
    expect(operation).toHaveBeenCalledOnce();
    expect(drained).toHaveBeenCalledOnce();
  } finally {
    heartbeat.release();
    finish.release();
    vi.useRealTimers();
    await client.close();
    await adapter.close();
    await adapter.drainOperations();
  }
});

it('skips schema lookup if a tool returns after expiry before the timer fires', async () => {
  const connector = new Fixture();
  const adapter = createAdapter(pkg, connector, { totalTimeoutMs: 200, idleTimeoutMs: 100 });
  const client = new Client({ name: 'deadline', version: '1' });
  const [down, up] = InMemoryTransport.createLinkedPair();
  const list = vi.spyOn(connector, 'listTools');
  try {
    await adapter.connect(up);
    await client.connect(down);
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    vi.spyOn(connector, 'callTool').mockImplementation(async () => {
      now.mockReturnValue(101);
      return { content: [] };
    });
    await expect(client.callTool({ name: 'late' })).rejects.toThrow(/deadline/);
    expect(list).not.toHaveBeenCalled();
  } finally {
    await client.close();
    await adapter.close();
    await adapter.drainOperations();
  }
});

it('cancels just the Gemini interaction whose progress notification failed', async () => {
  const paths: string[] = [];
  const held = latch();
  const release = latch();
  const cancel = latch();
  let starts = 0;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.hostname !== 'generativelanguage.googleapis.com') throw new Error('Unexpected origin');
    const action = `${req.method} ${url.pathname}`;
    paths.push(action);
    switch (action) {
      case 'POST /v1beta/interactions':
        return Response.json({ id: ++starts === 1 ? 'other' : 'failed', status: 'in_progress' });
      case 'GET /v1beta/interactions/other':
        held.release();
        await release.ready;
        req.signal.throwIfAborted();
        return Response.json({
          id: 'other',
          status: 'completed',
          outputs: [{ type: 'text', text: 'ok' }],
        });
      case 'GET /v1beta/interactions/failed':
        return Response.json({ id: 'failed', status: 'in_progress' });
      case 'POST /v1beta/interactions/failed/cancel':
        req.signal.throwIfAborted();
        await cancel.ready;
        return Response.json({ id: 'failed', status: 'cancelled' });
      default:
        throw new Error('Unexpected interaction');
    }
  });
  const { mcpPackage } = (await import(
    new URL('../../../connectors/gemini-deep-research/dist/index.js', import.meta.url).href
  )) as { mcpPackage: McpPackage };
  const connector = mcpPackage.createServer({
    apiKey: 'fixture',
    headerName: 'Authorization',
    headerValue: 'fixture',
  });
  const adapter = createAdapter(mcpPackage, connector);
  const client = new Client({ name: 'progress', version: '1' });
  const [down, up] = InMemoryTransport.createLinkedPair();
  const send = up.send.bind(up);
  up.send = async (msg, options) => {
    if ('method' in msg && msg.method === 'notifications/progress')
      throw new Error('private transport error');
    return send(msg, options);
  };
  const tool = { name: 'deep_research', arguments: { topic: 'fixture' } };
  try {
    await connector.initialize();
    await adapter.connect(up);
    await client.connect(down);
    const other = client.callTool(tool).catch((error: unknown) => ({ error }));
    await held.ready;
    const failed = client.callTool(tool, { onprogress() {} });
    await expect(failed).rejects.toThrow(/progress delivery failed/i);
    await expect(failed).rejects.not.toThrow(/private transport error/);
    release.release();
    expect(await other).toMatchObject({ content: [{ text: 'ok' }, expect.anything()] });
    const drained = vi.fn();
    const closing = adapter.drainOperations().then(drained);
    await turn();
    expect(drained).not.toHaveBeenCalled();
    expect(paths).toEqual([
      'POST /v1beta/interactions',
      'GET /v1beta/interactions/other',
      'POST /v1beta/interactions',
      'GET /v1beta/interactions/failed',
      'POST /v1beta/interactions/failed/cancel',
    ]);
    cancel.release();
    await closing;
  } finally {
    release.release();
    cancel.release();
    await adapter.drainOperations();
    await client.close();
    await adapter.close();
    await connector.close();
  }
});

it('ends an incomplete HTTP body at the deadline without starting a connector', async () => {
  const createServer = vi.fn(pkg.createServer);
  const runtime = createConnectorHttpServer(
    { ...pkg, createServer },
    {
      ...(await loadConfig({ MCP_LOCAL_TEST_MODE: 'true', MCP_HOST: '127.0.0.1' })),
      totalTimeoutMs: 100,
    },
  );
  await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const port = (runtime.server.address() as { port: number }).port;
  const post = request(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const reply = new Promise<{ status?: number; text: string }>((resolve, reject) => {
      post.on('error', reject);
      post.on('response', (res) => {
        let text = '';
        res.on('data', (data) => {
          text += data;
        });
        res.on('end', () => resolve({ status: res.statusCode, text }));
      });
    });
    post.write('{"jsonrpc":');
    await expect(reply).resolves.toEqual({
      status: 504,
      text: '{"error":"request_deadline_exceeded"}',
    });
    expect(createServer).not.toHaveBeenCalled();
  } finally {
    post.destroy();
    await runtime.close();
  }
});

it.each(['auto', 'legacy'])('%s: closes a stalled HTTP response after idle expiry', async (era) => {
  const aborted = latch();
  const closed = latch();
  const blocked = latch();
  const runtime = createConnectorHttpServer(
    {
      ...pkg,
      createServer() {
        const connector = new Fixture();
        connector.callTool = async (_name, _args, call) => {
          call?.signal.addEventListener('abort', aborted.release, { once: true });
          await aborted.ready;
          return { content: [] };
        };
        return connector;
      },
    },
    {
      ...(await loadConfig({ MCP_LOCAL_TEST_MODE: 'true', MCP_HOST: '127.0.0.1' })),
      totalTimeoutMs: 3500,
      idleTimeoutMs: 100,
    },
  );
  await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const port = (runtime.server.address() as { port: number }).port;
  const client = new Client(
    { name: 'backpressure', version: '1' },
    era === 'auto' ? { versionNegotiation: { mode: 'auto' } } : {},
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
    );
    let destroyed = false;
    runtime.server.on('request', (req, res) => {
      if (req.method !== 'POST') return;
      res.once('close', () => {
        destroyed = res.destroyed;
        closed.release();
      });
      // Simulate a full output buffer that never emits drain.
      vi.spyOn(res, 'write').mockImplementation(() => {
        blocked.release();
        return false;
      });
    });
    const result = client.callTool({ name: 'stall' }, { timeout: 3000 }).catch((e) => e);
    await Promise.all([blocked.ready, aborted.ready]);
    expect(destroyed).toBe(false);
    await vi.waitFor(() => expect(destroyed).toBe(true), { timeout: 1700 });
    await closed.ready;
    expect(await result).toBeInstanceOf(Error);
  } finally {
    await client.close();
    await runtime.close();
  }
});

it.each([
  ['auto', 'shutdown', 'initialize'],
  ['legacy', 'shutdown', 'initialize'],
  ['auto', 'disconnect', 'initialize'],
  ['legacy', 'disconnect', 'initialize'],
  ['auto', 'shutdown', 'tool'],
  ['legacy', 'shutdown', 'tool'],
  ['auto', 'shutdown', 'failed close'],
  ['legacy', 'shutdown', 'failed close'],
  ['auto', 'disconnect', 'tool'],
  ['legacy', 'disconnect', 'tool'],
  ['auto', 'deadline', 'initialize'],
  ['legacy', 'deadline', 'initialize'],
  ['auto', 'deadline', 'tool'],
  ['legacy', 'deadline', 'tool'],
] as const)('%s: HTTP %s drains the pending %s and closes once', async (era, cause, phase) => {
  const started = latch();
  const finish = latch();
  const disconnected = latch();
  const aborted = latch();
  const closed = latch();
  const actions: string[] = [];
  let hold = false;
  const runtime = createConnectorHttpServer(
    {
      ...pkg,
      createServer() {
        const connector = new Fixture();
        if (hold) {
          connector.initialize = async () => {
            if (phase !== 'initialize') return;
            started.release();
            await finish.ready;
            actions.push('initialized');
          };
          connector.callTool = async (_name, _args, call) => {
            call?.signal.addEventListener('abort', aborted.release, { once: true });
            started.release();
            await finish.ready;
            actions.push('finished');
            return { content: [] };
          };
          connector.close = async () => {
            actions.push('closed');
            closed.release();
            if (phase === 'failed close') throw new Error('private cleanup details');
          };
        }
        return connector;
      },
    },
    {
      ...(await loadConfig({ MCP_LOCAL_TEST_MODE: 'true', MCP_HOST: '127.0.0.1' })),
      totalTimeoutMs: cause === 'deadline' ? 250 : 3000,
    },
  );
  await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const port = (runtime.server.address() as { port: number }).port;
  const client = new Client(
    { name: 'test', version: '1' },
    era === 'auto' ? { versionNegotiation: { mode: 'auto' } } : {},
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
    );
    hold = true;
    // The legacy client can still be opening its GET stream after connect() resolves.
    runtime.server.on('request', (req, res) => {
      if (req.method === 'POST') res.once('close', disconnected.release);
    });
    const call = client.callTool({ name: 'late' }, { timeout: 1500 });
    const deadline =
      phase === 'initialize'
        ? 'request_deadline_exceeded'
        : 'Request cancelled or deadline exceeded';
    const rejected = expect(call).rejects.toThrow(cause === 'deadline' ? deadline : undefined);
    await started.ready;
    const stop =
      cause === 'shutdown' ? runtime.close() : cause === 'disconnect' ? client.close() : undefined;
    await rejected;
    await disconnected.ready;
    if (phase !== 'initialize') await aborted.ready;
    if (cause === 'shutdown') expect(runtime.close()).toBe(stop);
    await turn();
    expect(actions).toEqual([]);
    finish.release();
    if (phase === 'failed close') {
      await expect(stop).rejects.toThrow(/^MCP runtime shutdown failed$/);
      expect(runtime.close()).toBe(stop);
    } else await stop;
    await closed.ready;
    const expected = [phase === 'initialize' ? 'initialized' : 'finished', 'closed'];
    expect(actions).toEqual(expected);
    if (phase !== 'failed close') await runtime.close();
    expect(actions).toEqual(expected);
  } finally {
    finish.release();
    await client.close();
    await runtime.close().catch((error) => {
      if (phase !== 'failed close') throw error;
    });
  }
});
