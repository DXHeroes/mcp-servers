// Exercise the packaged CLIs against the local HTTPS fixture after the route checks.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../packages/runtime/package.json', import.meta.url));
const sdk = (suffix) =>
  import(pathToFileURL(require.resolve(`@modelcontextprotocol/client${suffix}`)));
const { Client, StreamableHTTPClientTransport } = await sdk('');
const { StdioClientTransport } = await sdk('/stdio');

const [id, port, pipe] = process.argv.slice(2);
const url = new URL(`http://127.0.0.1:${port}/mcp`);
const auth = { Authorization: 'Bearer synthetic-service-token' };
const modern = '2026-07-28';
const legacy = '2025-11-25';
const clients = [];
const diagnostics = [];
const protocolErrors = [];
const encodedTokens = Array.from('ABCDEFGHI', (key) =>
  Buffer.from(key.repeat(64)).toString('base64url'),
);
const calls = {};
const names = {
  fio: ['fio_get_period', 'fio_get_statement'],
  cnb: ['cnb_convert_to_czk', 'cnb_get_rates'],
  vies: ['vies_check_vat'],
};

function checkOutput(value) {
  const text = JSON.stringify(value);
  const marker =
    /([A-I])\1{63}|synthetic-service|fioapi\.fio\.cz|never_return_this|fixture_fio_account|fixture_fio_note/;
  assert.ok(
    !marker.test(text) && !encodedTokens.some((token) => text.includes(token)),
    'Found private fixture data in MCP output',
  );
}

async function open(protocol, key) {
  const client = new Client(
    { name: 'finance-smoke', version: '1.0.0' },
    protocol === modern ? { versionNegotiation: { mode: 'auto' } } : {},
  );
  clients.push(client);
  client.onerror = (error) => protocolErrors.push(String(error));
  if (protocol === 'stdio') {
    const transport = new StdioClientTransport({
      command: 'docker',
      args: ['start', '-ai', pipe],
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk) => diagnostics.push(chunk.toString()));
    await client.connect(transport);
  } else {
    const headers = { ...auth };
    if (key) {
      headers['X-MCP-Credential-Mode'] = 'per_user';
      headers['X-MCP-Upstream-Credential'] = Buffer.from(key.repeat(64)).toString('base64url');
    }
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    assert.equal(client.getNegotiatedProtocolVersion(), protocol);
  }
  const catalog = await client.listTools();
  checkOutput(catalog);
  assert.equal(catalog.nextCursor, undefined);
  assert.deepEqual(catalog.tools.map((tool) => tool.name).sort(), names[id]);
  for (const { annotations } of catalog.tools) {
    assert.equal(annotations?.readOnlyHint, true);
    assert.equal(annotations.destructiveHint, false);
  }
  return async (name, args, expectedError) => {
    const started = performance.now();
    const result = await client.callTool({ name, arguments: args });
    const elapsed = performance.now() - started;
    checkOutput(result);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 128 * 1024);
    assert.equal(Boolean(result.isError), Boolean(expectedError), name);
    const data = result.structuredContent;
    assert.ok(data, name);
    assert.deepEqual(JSON.parse(result.content[0].text), data);
    if (expectedError) {
      assert.equal(data.code, expectedError, name);
      for (const field of ['valid', 'rate', 'amountCzk', 'transactions', 'closingBalance']) {
        assert.ok(!Object.hasOwn(data, field), field);
      }
    }
    if (expectedError === 'INVALID_RESPONSE') {
      assert.equal(data.retryable, id !== 'vies');
      assert.equal(data.retryAfterSeconds, { fio: 30, cnb: 60 }[id]);
    }
    if (expectedError === 'TIMEOUT') {
      // Include the local transport on both sides of the connector's 20 s deadline.
      assert.ok(elapsed > 19000 && elapsed < 22500, `${name}: ${elapsed} ms`);
      assert.match(data.message, /deadline/i);
    }
    calls[protocol] = (calls[protocol] ?? 0) + 1;
    return data;
  };
}

async function fio() {
  const missing = await fetch(url, {
    method: 'POST',
    headers: { ...auth, 'X-MCP-Credential-Mode': 'per_user' },
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(missing.status, 400);
  assert.deepEqual(await missing.json(), { error: 'upstream_credential_required' });
  const period = { from: '2025-03-29', to: '2025-03-31' };
  const statement = { year: 2025, id: 3 };
  const read = 'fio_get_period';
  const byId = 'fio_get_statement';
  const shared = await open(modern);
  const personal = await open(legacy, 'B');
  const sameToken = await open(legacy, 'A');
  // Let both requests finish so teardown cannot mask a failed assertion by aborting its peer.
  const pair = await Promise.allSettled([shared(read, period), personal(byId, statement)]);
  const [first, second] = pair.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
  await sameToken(byId, statement, 'RATE_LIMITED');
  await (await open(modern, 'C'))(read, period, 'INVALID_RESPONSE');
  await (await open(modern, 'D'))(read, period, 'STRONG_AUTH_REQUIRED');
  const large = await (await open(modern, 'F'))(read, period);
  await (await open(modern, 'G'))(read, period, 'PERIOD_TOO_LARGE');
  const stdio = await open('stdio');
  const last = await stdio(byId, statement);
  await stdio(read, period, 'RATE_LIMITED');
  for (const row of [first, second, large, last]) {
    assert.equal(row.totalCount, 1);
    assert.equal(row.openingBalance, '9007199254740995.43');
    assert.equal(row.closingBalance, '2.42');
    assert.deepEqual(row.transactions, [
      {
        id: row === second ? '9007199254740998' : '9007199254740997',
        date: '2025-03-30',
        currency: 'CZK',
        amount: '-9007199254740993.01',
        constantSymbol: '0558',
        specificSymbol: '000007',
      },
    ]);
  }
  await (await open(modern, 'H'))(read, period, 'INVALID_RESPONSE');
  await (await open(legacy, 'I'))(byId, statement, 'INVALID_RESPONSE');
  await (await open(legacy, 'E'))(read, period, 'TIMEOUT');
}

async function cnb(protocol) {
  const call = await open(protocol);
  const list = (day, code) => call('cnb_get_rates', { date: `2025-01-0${day}` }, code);
  const convert = (day, currency, amount, code) =>
    call('cnb_convert_to_czk', { date: `2025-01-0${day}`, currency, amount }, code);
  const sheet = await list(3);
  assert.equal(sheet.rates.length, 31);
  assert.equal(sheet.validFor, '2025-01-03');
  assert.equal(sheet.rates.find((r) => r.currencyCode === 'TRY').amount, 100);
  assert.equal(sheet.rates.find((r) => r.currencyCode === 'GBP').rate, '30.310');
  const row = await convert(5, 'php', '200');
  assert.deepEqual([row.amountCzk, row.validFor, row.rateAmount], ['84.09', '2025-01-03', 100]);
  await list(4, 'RESPONSE_TOO_LARGE');
  await convert(5, 'BAD', '200', 'UNKNOWN_CURRENCY');
  await list(7, 'UPSTREAM_UNAVAILABLE');
  await convert(8, 'EUR', '2', 'INVALID_RESPONSE');
  if (protocol === modern) await list(2, 'TIMEOUT');
}

async function vies(protocol) {
  const call = await open(protocol);
  const vat = (vatNumber, code, countryCode = 'CZ') =>
    call('vies_check_vat', { countryCode, vatNumber }, code);
  assert.equal((await vat('100', undefined, 'cz')).valid, true);
  assert.equal((await vat('200', undefined, 'cz')).valid, false);
  await vat('301', 'MS_UNAVAILABLE', 'cz');
  await vat('600', 'MS_MAX_CONCURRENT_REQ', 'cz');
  const row = await vat('00111');
  assert.deepEqual(
    [row.vatNumber, row.name, row.address, row.requestIdentifier],
    ['00111', 'Žluťoučký kůň', 'Ulice 42\nNové Město', 'abc-123'],
  );
  await vat('00112', 'RESPONSE_TOO_LARGE');
  await vat('998', 'UPSTREAM_UNAVAILABLE');
  await vat('00113', 'INVALID_RESPONSE');
  if (protocol === modern) await vat('999', 'TIMEOUT');
}

try {
  if (id === 'fio') await fio();
  else {
    const exercise = { cnb, vies }[id];
    for (const protocol of [legacy, modern, 'stdio']) await exercise(protocol);
  }
} finally {
  await Promise.all(clients.map((client) => client.close()));
}
checkOutput(diagnostics.join(''));
checkOutput(protocolErrors);
assert.deepEqual(protocolErrors, []);
console.log(JSON.stringify(calls));
