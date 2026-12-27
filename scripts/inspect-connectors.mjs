// Run in a fresh Node process with the relocated inventory as its working directory.
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { readFileSync, realpathSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { Socket } from 'node:net';
import { sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const credentials = {
  'abra-flexi': 'https://203.0.113.10/c/fixture|fixture:synthetic',
  byzdata: null,
  fakturoid: 'fixture:client:synthetic',
  'gemini-deep-research': `AIza${'x'.repeat(35)}`,
  merk: 'a'.repeat(40),
  postgres: 'postgresql://fixture:Synthetic42@db.example.org:5432/fixture?sslmode=require',
  toggl: 'a'.repeat(32),
};

const attempts = [];
function offline() {
  attempts.push(new Error('Unexpected network request'));
  throw attempts.at(-1);
}
globalThis.fetch = offline;
Socket.prototype.connect = offline;
dns.lookup = dns.promises.lookup = offline;
syncBuiltinESMExports();

async function checkCancellation(server, kit) {
  const controller = new AbortController();
  const states = [];
  globalThis.fetch = async (_, { signal }) => {
    states.push(signal?.aborted);
    controller.abort();
    states.push(signal?.aborted);
    throw controller.signal.reason;
  };
  try {
    await kit.withToolCallContext({ signal: controller.signal }, () =>
      server.callTool('toggl_me', {}),
    );
    assert.deepEqual(
      states,
      [false, true],
      'Toggl must receive cancellation from the inventory kit',
    );
  } finally {
    globalThis.fetch = offline;
  }
}

function load(file) {
  const path = realpathSync(file);
  assert.ok(path.startsWith(process.cwd() + sep), file);
  return import(pathToFileURL(path).href);
}

const { packages } = JSON.parse(readFileSync('inventory.json', 'utf8'));
const contracts = {};
for (const { name, entry, kitEntry } of packages.filter((p) => p.kitEntry)) {
  const { mcpPackage } = await load(entry);
  const kit = await load(kitEntry);
  const { metadata, defaultToolPermissions, seed } = mcpPackage;
  const { id } = metadata;
  assert.equal(name, `@dxheroes/mcp-${id}`);
  assert.ok(Object.hasOwn(credentials, id));
  const apiKey = credentials[id];
  assert.equal(metadata.requiresApiKey, Boolean(apiKey));
  const server = mcpPackage.createServer(
    apiKey ? { apiKey, headerName: 'Authorization', headerValue: apiKey } : null,
  );
  try {
    assert.ok(server instanceof kit.McpServer, id);
    await server.initialize();
    const tools = kit.normalizeToolInputSchemas(await server.listTools());
    contracts[id] = {
      metadata,
      defaultToolPermissions,
      seed,
      tools,
      resources: await server.listResources(),
      prompts: await server.listPrompts(),
    };
    if (id === 'toggl') await checkCancellation(server, kit);
  } finally {
    await server.close();
  }
}
assert.deepEqual(attempts, []);
process.stdout.write(JSON.stringify(contracts));
