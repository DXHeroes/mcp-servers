// Runs only on the internal Docker network. Log fixed scenario names, never request data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { gzipSync } from 'node:zlib';

const file = (name) => readFileSync(new URL(name, import.meta.url));
const daily = file('cnb-2025-01-03.json.txt').toString('utf8');
const mib = 1024 * 1024;
const pad = (text, bytes) => text.padEnd(text.length + bytes - Buffer.byteLength(text), ' ');

function reply(res, text) {
  const body = gzipSync(text);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Encoding': 'gzip',
  });
  res.write(body.subarray(0, 7));
  res.end(body.subarray(7));
}

function stall(res, id) {
  console.log(`${id}-stall`);
  res.on('close', () => console.log(`${id}-closed`));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.write('{"pending":');
}

function redirect(res) {
  res.writeHead(307, { Location: '/unexpected' });
  res.end('never_return_this');
}

function fio(req, res) {
  assert.equal(req.method, 'GET');
  const match =
    /^\/v1\/rest\/(periods|by-id)\/([A-I])\2{63}\/(2025-03-29\/2025-03-31|2025\/3)\/transactions\.json$/.exec(
      req.url,
    );
  assert.ok(match);
  const [, route, token, range] = match;
  const numbered = route === 'by-id';
  assert.equal(numbered, range === '2025/3');
  if (token !== 'A') assert.equal(numbered, token === 'B' || token === 'I');
  if (token === 'E') return stall(res, 'fio');
  const scenario = {
    A: numbered ? 'statement' : 'period',
    B: 'personal',
    C: 'redirect',
    D: 'strong-auth',
    F: 'limit',
    G: 'oversize',
    H: 'duplicate-period',
    I: 'duplicate-statement',
  };
  console.log(`fio-${scenario[token]}`);
  if (token === 'C') return redirect(res);
  if (token === 'D') {
    res.writeHead(422, { 'Content-Type': 'text/plain' });
    return res.end(`never_return_this ${token.repeat(64)}`);
  }
  // Keep the numeric wire tokens intact, including values beyond Number.MAX_SAFE_INTEGER.
  const id = token === 'B' ? '9007199254740998' : '9007199254740997';
  const balance =
    token === 'H' || token === 'I'
      ? '"closingBalance":42,"cl\\u006fsingBalance":2.42'
      : '"closingBalance":2.42';
  const text = `{"accountStatement":{
    "info":{"dateStart":"2025-03-29+0100","dateEnd":"2025-03-31+0200","currency":"CZK",
      "openingBalance":9007199254740995.43,${balance},"accountId":"fixture_fio_account",
      "idList":${numbered ? 3 : null},"yearList":${numbered ? 2025 : null}},
    "transactionList":{"transaction":[{
      "column22":{"value":${id}},"column0":{"value":"2025-03-30+0100"},
      "column1":{"value":-9007199254740993.01},"column14":{"value":"CZK"},
      "column4":{"value":"0558"},"column5":null,"column6":{"value":"000007"},
      "column16":{"value":"fixture_fio_note"}}]},
    "associatedMessage":"never_return_this"}}`;
  if (token === 'F' || token === 'G')
    return reply(res, pad(text, 16 * mib + Number(token === 'G')));
  reply(res, text);
}

function cnb(req, res) {
  assert.equal(req.method, 'GET');
  const url = new URL(req.url, 'https://api.cnb.cz');
  assert.equal(url.pathname, '/cnbapi/exrates/daily');
  assert.equal(url.searchParams.get('lang'), 'EN');
  assert.equal(url.searchParams.size, 2);
  const date = url.searchParams.get('date');
  assert.match(date, /^2025-01-0[234578]$/);
  const day = date.slice(-2);
  if (day === '02') return stall(res, 'cnb');
  console.log(`cnb-${day}`);
  if (day === '07') return redirect(res);
  if (day === '08') {
    return reply(
      res,
      '{"rates":[{"validFor":"2025-01-08","currencyCode":"EUR","amount":1,"rate":25.160,"\\u0072ate":4.05}],"note":"never_return_this"}',
    );
  }
  reply(res, day === '05' ? daily : pad(daily, mib + Number(day === '04')));
}

// Fictional data from the European Commission's VIES test service.
const valid = {
  countryCode: 'CZ',
  vatNumber: '100',
  requestDate: '2026-12-26T13:06:12.756Z',
  valid: true,
  requestIdentifier: '',
  name: 'John Doe',
  address: '123 Main St, Anytown, UK',
};
async function vies(req, res) {
  assert.equal(req.method, 'POST');
  assert.equal(req.url, '/taxation_customs/vies/rest-api/check-vat-number');
  assert.equal(req.headers['content-type'].split(';')[0].trim(), 'application/json');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const { vatNumber } = body;
  assert.deepEqual(body, { countryCode: 'CZ', vatNumber });
  assert.match(vatNumber, /^(100|200|301|600|0011[123]|998|999)$/);
  if (vatNumber === '999') return stall(res, 'vies');
  console.log(`vies-${vatNumber}`);
  switch (vatNumber) {
    case '100':
      return reply(res, JSON.stringify(valid));
    case '200':
      return reply(
        res,
        JSON.stringify({
          ...valid,
          vatNumber,
          valid: false,
          name: '---',
          address: '---',
          requestDate: '2026-12-26T13:06:12.788Z',
        }),
      );
    case '301':
    case '600': {
      const error = vatNumber === '301' ? 'MS_UNAVAILABLE' : 'MS_MAX_CONCURRENT_REQ';
      return reply(res, JSON.stringify({ actionSucceed: false, errorWrappers: [{ error }] }));
    }
    case '998':
      return redirect(res);
    case '00113':
      return reply(
        res,
        '{"countryCode":"CZ","vatNumber":"00113","requestDate":"2025-01-08T12:00:00Z","valid":true,"v\\u0061lid":false,"note":"never_return_this"}',
      );
    default: {
      const text = JSON.stringify({
        ...valid,
        vatNumber,
        name: 'Žluťoučký kůň',
        address: 'Ulice 42\nNové Město',
        requestIdentifier: 'abc-123',
      });
      return reply(res, pad(text, mib + Number(vatNumber === '00112')));
    }
  }
}

const handlers = new Map([
  ['fioapi.fio.cz', fio],
  ['api.cnb.cz', cnb],
  ['ec.europa.eu', vies],
]);
const server = createServer(
  { cert: file('server.crt'), key: file('server.key') },
  async (req, res) => {
    try {
      assert.equal(req.headers['x-mcp-credential-mode'], undefined);
      assert.equal(req.headers['x-mcp-upstream-credential'], undefined);
      assert.equal(req.headers['x-mcp-upstream-context'], undefined);
      if (req.headers.host === 'api.track.toggl.com') {
        assert.equal(req.method, 'GET');
        assert.equal(req.url, '/api/v9/me');
        assert.equal(
          req.headers.authorization,
          `Basic ${Buffer.from('synthetic_tls_fixture:api_token').toString('base64')}`,
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: 42, fullname: 'Synthetic TLS identity' }));
      }
      assert.equal(req.headers.authorization, undefined);
      const handle = handlers.get(req.headers.host);
      assert.ok(handle);
      await handle(req, res);
    } catch {
      console.log('unexpected');
      res.writeHead(400);
      res.end('Unexpected synthetic request');
    }
  },
);
server.listen(443, '0.0.0.0', () => console.log('ready'));
