import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../packages/runtime/package.json', import.meta.url));
const { Client, StreamableHTTPClientTransport } = await import(
  pathToFileURL(require.resolve('@modelcontextprotocol/client'))
);
const { StdioClientTransport } = await import(
  pathToFileURL(require.resolve('@modelcontextprotocol/client/stdio'))
);
const [id, port, stdioName, ...paths] = process.argv.slice(2);
const origin = `http://127.0.0.1:${port}`;
const service = { Authorization: 'Bearer synthetic-service-token' };
const perUser = { 'X-MCP-Credential-Mode': 'per_user' };
const headers = stdioName
  ? service
  : {
      ...service,
      ...perUser,
      'X-MCP-Upstream-Credential': Buffer.from('synthetic-oauth').toString('base64url'),
    };
const checks = [];
async function health() {
  const until = Date.now() + 15000;
  while (true) {
    try {
      const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(1500) });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).status, 'ready');
      return;
    } catch (error) {
      if (Date.now() >= until) throw error;
      await delay(100);
    }
  }
}
async function denied(url, headers, status, error) {
  const response = await fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(3000) });
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}
async function exercise(client) {
  const { tools, nextCursor } = await client.listTools();
  assert.equal(nextCursor, undefined);
  assert.ok(tools.length);
  assert.equal(
    (await client.callTool({ name: '__synthetic_unknown_tool__', arguments: {} })).isError,
    true,
  );
  return tools.map((tool) => tool.name).sort();
}
for (const path of paths) {
  await health();
  const url = new URL(path, origin);
  const { Authorization, ...withoutService } = headers;
  assert.ok(Authorization);
  await denied(url, withoutService, 401, 'unauthorized');
  if (!stdioName) {
    await denied(url, service, 400, 'per_user_required');
    await denied(url, { ...service, ...perUser }, 400, 'upstream_credential_required');
  }
  for (const modern of [false, true]) {
    const client = new Client(
      { name: 'image-smoke', version: '1.0.0' },
      modern ? { versionNegotiation: { mode: 'auto' } } : {},
    );
    try {
      await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
      const protocol = client.getNegotiatedProtocolVersion();
      assert.equal(protocol, modern ? '2026-07-28' : '2025-11-25');
      const names = await exercise(client);
      if (id === 'toggl') {
        const result = await client.callTool({ name: 'toggl_me', arguments: {} });
        assert(!result.isError, JSON.stringify(result));
        assert.match(result.content[0].text, /Synthetic TLS identity/);
      }
      if (id === 'postgres') {
        const result = await client.callTool({
          name: 'postgres_query',
          arguments: { sql: 'SELECT 42 AS synthetic_answer' },
        });
        assert(!result.isError, JSON.stringify(result));
        assert.match(result.content[0].text, /synthetic_answer\D+42/);
      }
      checks.push({ route: id + url.pathname, protocol, names });
    } finally {
      await client.close();
    }
  }
}
if (stdioName) {
  const client = new Client({ name: 'image-stdio', version: '1.0.0' });
  const errors = [];
  client.onerror = (error) => errors.push(String(error));
  try {
    await client.connect(
      new StdioClientTransport({
        command: 'docker',
        args: ['start', '-ai', stdioName],
        stderr: 'pipe',
      }),
    );
    checks.push({ route: `${id}/mcp`, protocol: 'stdio', names: await exercise(client) });
  } finally {
    await client.close();
  }
  assert.deepEqual(errors, []);
}
console.log(JSON.stringify(checks));
