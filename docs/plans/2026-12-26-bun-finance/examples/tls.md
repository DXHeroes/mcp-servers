# Zkouška Fia, ČNB a VIES přes TLS

[Zpráva](../report.md#samostatná-zkouška-obrazů-s-tls) popisuje všech 56 volání a jejich očekávané výsledky. Skript používá výhradně umělé přístupové údaje.

Z kořene čisté kopie po `bun run check` spustit celý blok v shellu. Potřebuje stejné vybavení jako `check:images`. Docker musí mít přístup k dočasnému adresáři. Python nesmí mít vypnuté kontroly `assert`. Po třech zkouškách časového limitu a úklidu má skript vypsat `56 calls passed`.

Příklad znovu sestaví tři obrazy. Klient MCP se k nim připojí přes místní HTTP a stdio. Mezi konektorem a náhradou poskytovatele běží HTTPS. Certifikátům pro tento pokus důvěřují jen testované kontejnery. Odpovědi ČNB a testovací služby VIES jsou přímo ve skriptu. Jméno a adresa u čísla `100` jsou fiktivní. Během zkoušky se žádný konektor nedostane na internet.

```sh
python3 - <<'PY'
import json
from collections import Counter
import runpy
import subprocess
import tempfile
from contextlib import ExitStack
from pathlib import Path

if not __debug__:
    raise SystemExit('Run Python without -O')
smoke = runpy.run_path('scripts/test-containers.py')
docker, start = smoke['docker'], smoke['start']
network, base, common = smoke['PREFIX'], smoke['BASE'], smoke['COMMON']
hosts = ['fioapi.fio.cz', 'api.cnb.cz', 'ec.europa.eu']

provider = r"""
// Only run on an isolated Docker network. Never print request headers, paths or bodies.
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
const file = name => readFileSync('/test/' + name);
// The Czech National Bank returned the same list for all three dates.
const daily = `{"rates":[{"validFor":"2025-01-03","order":2,"country":"Australia","currency":"dollar","amount":1,"currencyCode":"AUD","rate":15.195},
{"validFor":"2025-01-03","order":2,"country":"Brazil","currency":"real","amount":1,"currencyCode":"BRL","rate":3.967},
{"validFor":"2025-01-03","order":2,"country":"Bulgaria","currency":"lev","amount":1,"currencyCode":"BGN","rate":12.861},
{"validFor":"2025-01-03","order":2,"country":"Canada","currency":"dollar","amount":1,"currencyCode":"CAD","rate":16.949},
{"validFor":"2025-01-03","order":2,"country":"China","currency":"renminbi","amount":1,"currencyCode":"CNY","rate":3.338},
{"validFor":"2025-01-03","order":2,"country":"Denmark","currency":"krone","amount":1,"currencyCode":"DKK","rate":3.372},
{"validFor":"2025-01-03","order":2,"country":"EMU","currency":"euro","amount":1,"currencyCode":"EUR","rate":25.155},
{"validFor":"2025-01-03","order":2,"country":"Hongkong","currency":"dollar","amount":1,"currencyCode":"HKD","rate":3.140},
{"validFor":"2025-01-03","order":2,"country":"Hungary","currency":"forint","amount":100,"currencyCode":"HUF","rate":6.064},
{"validFor":"2025-01-03","order":2,"country":"Iceland","currency":"krona","amount":100,"currencyCode":"ISK","rate":17.457},
{"validFor":"2025-01-03","order":2,"country":"IMF","currency":"SDR","amount":1,"currencyCode":"XDR","rate":31.752},
{"validFor":"2025-01-03","order":2,"country":"India","currency":"rupee","amount":100,"currencyCode":"INR","rate":28.479},
{"validFor":"2025-01-03","order":2,"country":"Indonesia","currency":"rupiah","amount":1000,"currencyCode":"IDR","rate":1.509},
{"validFor":"2025-01-03","order":2,"country":"Israel","currency":"new shekel","amount":1,"currencyCode":"ILS","rate":6.685},
{"validFor":"2025-01-03","order":2,"country":"Japan","currency":"yen","amount":100,"currencyCode":"JPY","rate":15.545},
{"validFor":"2025-01-03","order":2,"country":"Malaysia","currency":"ringgit","amount":1,"currencyCode":"MYR","rate":5.428},
{"validFor":"2025-01-03","order":2,"country":"Mexico","currency":"peso","amount":1,"currencyCode":"MXN","rate":1.186},
{"validFor":"2025-01-03","order":2,"country":"New Zealand","currency":"dollar","amount":1,"currencyCode":"NZD","rate":13.697},
{"validFor":"2025-01-03","order":2,"country":"Norway","currency":"krone","amount":1,"currencyCode":"NOK","rate":2.147},
{"validFor":"2025-01-03","order":2,"country":"Philippines","currency":"peso","amount":100,"currencyCode":"PHP","rate":42.045},
{"validFor":"2025-01-03","order":2,"country":"Poland","currency":"zloty","amount":1,"currencyCode":"PLN","rate":5.889},
{"validFor":"2025-01-03","order":2,"country":"Romania","currency":"leu","amount":1,"currencyCode":"RON","rate":5.056},
{"validFor":"2025-01-03","order":2,"country":"Singapore","currency":"dollar","amount":1,"currencyCode":"SGD","rate":17.824},
{"validFor":"2025-01-03","order":2,"country":"South Africa","currency":"rand","amount":1,"currencyCode":"ZAR","rate":1.303},
{"validFor":"2025-01-03","order":2,"country":"South Korea","currency":"won","amount":100,"currencyCode":"KRW","rate":1.661},
{"validFor":"2025-01-03","order":2,"country":"Sweden","currency":"krona","amount":1,"currencyCode":"SEK","rate":2.199},
{"validFor":"2025-01-03","order":2,"country":"Switzerland","currency":"franc","amount":1,"currencyCode":"CHF","rate":26.870},
{"validFor":"2025-01-03","order":2,"country":"Thailand","currency":"baht","amount":100,"currencyCode":"THB","rate":70.902},
{"validFor":"2025-01-03","order":2,"country":"Turkey","currency":"lira","amount":100,"currencyCode":"TRY","rate":69.067},
{"validFor":"2025-01-03","order":2,"country":"United Kingdom","currency":"pound","amount":1,"currencyCode":"GBP","rate":30.310},
{"validFor":"2025-01-03","order":2,"country":"USA","currency":"dollar","amount":1,"currencyCode":"USD","rate":24.427}]}`.replaceAll('\n', '');
const rates = ['03', '04', '05'].map(day => ({ date: '2025-01-' + day, source: daily }));
// Responses from the European Commission's test service, including its fictitious contact.
const tax = [
  {"body":{"countryCode":"CZ","vatNumber":"100"},"data":{"countryCode":"CZ","vatNumber":"100","requestDate":"2026-12-26T13:06:12.756Z","valid":true,"requestIdentifier":"","name":"John Doe","address":"123 Main St, Anytown, UK"}},
  {"body":{"countryCode":"CZ","vatNumber":"200"},"data":{"countryCode":"CZ","vatNumber":"200","requestDate":"2026-12-26T13:06:12.788Z","valid":false,"requestIdentifier":"","name":"---","address":"---"}},
  {"body":{"countryCode":"CZ","vatNumber":"301"},"data":{"actionSucceed":false,"errorWrappers":[{"error":"MS_UNAVAILABLE"}]}},
  {"body":{"countryCode":"CZ","vatNumber":"600"},"data":{"actionSucceed":false,"errorWrappers":[{"error":"MS_MAX_CONCURRENT_REQ"}]}}
];
const sentinels = ['private_note','account_number','never_return_this'];
const fio = (key, numbered) => JSON.stringify({
  accountStatement: {
    info: {
      dateStart: '2025-03-29+0100', dateEnd: '2025-03-31+0200', currency: 'CZK',
      openingBalance: 'before', closingBalance: 'after',
      idList: numbered ? 3 : null, yearList: numbered ? 2025 : null,
      accountId: sentinels[1]
    },
    transactionList: {
      transaction: [{
        column22: { value: 'ident' }, column0: { value: '2025-03-30+0100' },
        column1: { value: 'debit' }, column14: { value: 'CZK' },
        column4: { value: '0558' }, column5: null, column6: {value:'000007'},
        column16: { value: sentinels[0] },
      }]
    },
    associatedMessage: sentinels[2],
  },
}).replace('"before"', '9007199254740995.43').replace('"after"', '2.42')
    .replace('"debit"', '-9007199254740993.01').replace('"ident"', key === 'B' ? '9007199254740998' : '9007199254740997');
const server = createServer({cert:file('server.crt'),key:file('server.key')}, async (req,res)=>{
  try {
    const hang = (tag) => {
      console.log(tag);
      res.writeHead(200,{'Content-Type':'application/json'});
      res.write('{"pending":');
      res.on('close',()=>console.log('interrupted'));
    };
    assert(!req.headers.authorization && !req.headers['x-mcp-credential-mode'] && !req.headers['x-mcp-upstream-credential']);
    let text;
    let label;
    const url = new URL(req.url,'https://'+req.headers.host);
    if(url.hostname==='fioapi.fio.cz') {
      assert.equal(req.method,'GET');
      const m = /^\/v1\/rest\/(periods|by-id)\/([A-Z])\2{63}\/(2025-03-29\/2025-03-31|2025\/3)\/transactions\.json$/.exec(req.url);
      assert(m && (m[1]==='by-id')===(m[3]==='2025/3'));
      const tag=m[2];
      label='fio-'+tag;
      console.log(label);
      if(tag==='C') {
        res.writeHead(307,{Location:'/unexpected'});
        res.end('never_return_this'); return;
      }
      if(tag==='D') {
        res.writeHead(422,{'Content-Type':'text/plain'});
        res.end('never_return_this ' + tag.repeat(64)); return;
      }
      if(tag==='E') {
        res.writeHead(200,{'Content-Type':'application/json'});
        res.write('{"accountStatement":');
        res.on('close',()=>console.log('interrupted')); return;
      }
      text=fio(tag,m[1]==='by-id');
      if(tag==='H'||tag==='I') text=text.replace('"closingBalance":','"closingBalance":42,"cl\\u006fsingBalance":');
      if(tag==='F' || tag==='G') text=text.padEnd(16*1024*1024+Number(tag==='G'),' ');
    }else if(url.hostname==='api.cnb.cz') {
      assert.equal(req.method,'GET');
      assert.equal(url.pathname,'/cnbapi/exrates/daily');
      const date=url.searchParams.get('date');
      assert.equal(url.searchParams.get('lang'),'EN');
      assert.equal(url.searchParams.size,2);
      if(date==='2025-01-02')return hang('cnb-stall');
      if(date==='2025-01-07'){
        console.log('cnb-redirect');
        res.writeHead(307,{Location:'/unexpected'});res.end('never_return_this');return;
      }
      text=date==='2025-01-08'?
        '{"rates":[{"validFor":"2025-01-08","currencyCode":"EUR","amount":1,"rate":25.160,"\\u0072ate":4.05}],"note":"never_return_this"}':
        rates.find(r=>r.date===date).source;
      if(date==='2025-01-03' || date==='2025-01-04') text=text.padEnd(1024*1024+Number(date==='2025-01-04'),' ');
      console.log('cnb-'+date);
    }else{
      assert.equal(url.hostname,'ec.europa.eu');
      assert.equal(req.method,'POST');
      assert.equal(req.url,'/taxation_customs/vies/rest-api/check-vat-number');
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assert.equal(req.headers['content-type'].split(';')[0].trim(),'application/json');
      if(body.vatNumber==='999')return hang('vies-stall');
      if(body.vatNumber==='998'){
        console.log('vies-redirect');
        res.writeHead(307,{Location:'/unexpected'});res.end('never_return_this');return;
      }
      if(body.vatNumber==='00113'){
        assert.deepEqual(body,{countryCode:'CZ',vatNumber:'00113'});
        text='{"countryCode":"CZ","vatNumber":"00113","requestDate":"2025-01-08T12:00:00Z","valid":true,"v\\u0061lid":false,"note":"never_return_this"}';
      }else if(['00111','00112'].includes(body.vatNumber)){
        assert.deepEqual(body,{countryCode:'CZ',vatNumber:body.vatNumber});
        text=JSON.stringify({...tax[0].data,...body,name:'Žluťoučký kůň',address:'Ulice 42\nNové Město',requestIdentifier:'abc-123'});
        text=text.padEnd(text.length+1024*1024-Buffer.byteLength(text)+Number(body.vatNumber==='00112'),' ');
      }else{
        const row=tax.find(r=>r.body.vatNumber===body.vatNumber);
        assert.deepEqual(row.body,body);
        text=JSON.stringify(row.data);
      }
      console.log('vies-'+body.vatNumber);
    }
    const compressed=gzipSync(text);
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Encoding':'gzip'});
    res.write(compressed.subarray(0,7));
    res.end(compressed.subarray(7));
  }catch{
    console.error('UNEXPECTED');
    res.writeHead(400);res.end('Unexpected synthetic request');
  }
});
server.listen(443,'0.0.0.0',()=>console.log('Ready'));
"""

client = r"""
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
const require = createRequire(resolve('packages/runtime/package.json'));
const sdk = name => import(pathToFileURL(require.resolve('@modelcontextprotocol/client' + name)));
const { Client, StreamableHTTPClientTransport } = await sdk('');
const { StdioClientTransport } = await sdk('/stdio');
const [service, port, pipe] = process.argv.slice(2);
const url = new URL(`http://127.0.0.1:${port}/mcp`);
const clients = [], diagnostics = [];
const checkOutput = value => {
  const text = JSON.stringify(value);
  assert(!/([A-I])\1{63}|synthetic-service|fioapi\.fio\.cz|never_return_this|account_number|private_note/.test(text));
};
let calls = 0;
const modern = '2026-07-28', legacy = '2025-11-25';

async function open(version, key) {
  const peer = new Client({ name: 'test', version: '1.0.0' },
    version === modern ? { versionNegotiation: { mode: 'auto' } } : {});
  clients.push(peer);
  if (version === 'stdio') {
    const transport = new StdioClientTransport({ command: 'docker', args: ['start', '-ai', pipe], stderr: 'pipe' });
    transport.stderr?.on('data', chunk => diagnostics.push(chunk.toString()));
    await peer.connect(transport);
  } else {
    const headers = { Authorization: 'Bearer synthetic-service' };
    if (key) {
      headers['X-MCP-Credential-Mode'] = 'per_user';
      headers['X-MCP-Upstream-Credential'] = Buffer.from(key.repeat(64)).toString('base64url');
    }
    await peer.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    assert.equal(peer.getNegotiatedProtocolVersion(), version);
  }
  const list = await peer.listTools();
  checkOutput(list);
  const { tools } = list;
  assert.deepEqual(tools.map(t => t.name).sort(), {
    fio: ['fio_get_period', 'fio_get_statement'],
    cnb: ['cnb_convert_to_czk', 'cnb_get_rates'],
    vies: ['vies_check_vat']
  }[service]);
  assert(tools.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint));
  return async (name, args, code) => {
    const started = performance.now();
    const result = await peer.callTool({ name, arguments: args });
    const elapsed = performance.now() - started;
    calls++;
    assert.equal(Boolean(result.isError), Boolean(code));
    assert(Buffer.byteLength(JSON.stringify(result)) <= 128 * 1024);
    checkOutput(result);
    assert(result.content[0]?.text);
    const data = result.structuredContent;
    if (code === 'INVALID_RESPONSE') {
      assert.deepEqual(data, JSON.parse(result.content[0].text));
      assert.equal(data.retryable, service !== 'vies');
      assert.equal(data.retryAfterSeconds, { fio: 30, cnb: 60 }[service]);
      for (const key of ['amountCzk', 'rate', 'closingBalance', 'transactions', 'valid']) {
        assert(!Object.hasOwn(data, key));
      }
    }
    if (code === 'TIMEOUT') {
      assert(elapsed > 19000 && elapsed < 22500);
      assert.match(JSON.stringify(result), /deadline|timed?[_ -]?out/i);
      assert(!Object.hasOwn(data ?? {}, 'valid'));
    } else if (code) {
      if (code !== 'redirect') assert.equal(data.code, code);
      assert(!Object.hasOwn(data, 'valid'));
    } else assert(data);
    return data;
  };
}

try {
  const until = performance.now() + 15000;
  while (true) {
    const ready = await fetch(new URL('/health', url), { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (ready?.ok) break;
    assert(performance.now() < until, 'HTTP connector was not ready');
    await wait(100);
  }
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  if (service === 'fio') {
    const request = { method: 'POST', headers: {
      Authorization: 'Bearer synthetic-service', 'X-MCP-Credential-Mode': 'per_user'
    }};
    const missing = await fetch(url, request);
    assert.equal(missing.status, 400);
    assert.equal((await missing.json()).error, 'upstream_credential_required');
    const period = { from: '2025-03-29', to: '2025-03-31' }, statement = { year: 2025, id: 3 };
    const read = 'fio_get_period', byId = 'fio_get_statement';
    const a = await open(modern), b = await open(legacy, 'B'), again = await open(legacy, 'A');
    const [first, second] = await Promise.all([a(read, period), b(byId, statement)]);
    await again(byId, statement, 'RATE_LIMITED');
    await (await open(modern, 'C'))(read, period, 'redirect');
    await (await open(modern, 'D'))(read, period, 'STRONG_AUTH_REQUIRED');
    const large = await (await open(modern, 'F'))(read, period);
    await (await open(modern, 'G'))(read, period, 'PERIOD_TOO_LARGE');
    const stdio = await open('stdio');
    const last = await stdio(byId, statement);
    await stdio(read, period, 'RATE_LIMITED');
    for (const row of [first, second, large, last]) {
      const tx = row.transactions[0];
      assert.equal(row.totalCount, 1);
      assert.equal(tx.id, row === second ? '9007199254740998' : '9007199254740997');
      assert.equal(tx.amount, '-9007199254740993.01');
      assert.equal(row.openingBalance, '9007199254740995.43');
      assert.equal(row.closingBalance, '2.42');
      assert.deepEqual([tx.constantSymbol, tx.specificSymbol], ['0558', '000007']);
    }
    await (await open(modern, 'H'))(read, period, 'INVALID_RESPONSE');
    await (await open(legacy, 'I'))(byId, statement, 'INVALID_RESPONSE');
    await (await open(legacy, 'E'))(read, period, 'TIMEOUT');
  } else for (const version of [legacy, modern, 'stdio']) {
    const call = await open(version);
    if (service === 'cnb') {
      const list = (day, code) => call('cnb_get_rates', { date: '2025-01-0' + day }, code);
      const convert = (day, currency, amount, code) =>
        call('cnb_convert_to_czk', { date: '2025-01-0' + day, currency, amount }, code);
      const sheet = await list(3);
      assert.equal(sheet.rates.length, 31);
      assert.equal(sheet.validFor, '2025-01-03');
      const row = await convert(5, 'php', '200');
      assert.deepEqual([row.amountCzk, row.validFor, row.rateAmount], ['84.09', '2025-01-03', 100]);
      await list(4, 'RESPONSE_TOO_LARGE');
      await convert(5, 'BAD', '200', 'UNKNOWN_CURRENCY');
      await list(7, 'redirect');
      await convert(8, 'EUR', '2', 'INVALID_RESPONSE');
      if (version === modern) await list(2, 'TIMEOUT');
    } else {
      const vat = (vatNumber, code, countryCode = 'CZ') => call('vies_check_vat', { countryCode, vatNumber }, code);
      assert.equal((await vat('100', undefined, 'cz')).valid, true);
      assert.equal((await vat('200', undefined, 'cz')).valid, false);
      await vat('301', 'MS_UNAVAILABLE', 'cz');
      await vat('600', 'MS_MAX_CONCURRENT_REQ', 'cz');
      const row = await vat('00111');
      assert.deepEqual([row.vatNumber, row.name, row.address, row.requestIdentifier],
        ['00111', 'Žluťoučký kůň', 'Ulice 42\nNové Město', 'abc-123']);
      await vat('00112', 'RESPONSE_TOO_LARGE');
      await vat('998', 'redirect');
      await vat('00113', 'INVALID_RESPONSE');
      if (version === modern) await vat('999', 'TIMEOUT');
    }
  }
  assert.equal(calls, { fio: 12, cnb: 19, vies: 25 }[service]);
  console.log(service, calls);
} finally {
  await Promise.allSettled(clients.map(peer => peer.close()));
  checkOutput(diagnostics.join(''));
}
"""

relay = """
const net = require('node:net');
net.createServer(client => {
  const server = net.connect(8080, 'target');
  client.on('error', () => server.destroy()).on('close', () => server.destroy());
  server.on('error', () => client.destroy()).on('close', () => client.destroy());
  client.pipe(server).pipe(client);
}).listen(8080, '0.0.0.0');
"""

with ExitStack() as stack:
    images = {name: smoke['build'](stack, name) for name in ('fio', 'cnb', 'vies')}
    tmp = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
    files = tmp / 'test'
    files.mkdir(mode=0o700)

    def openssl(*args):
        subprocess.run(['openssl', *args], cwd=tmp, check=True, timeout=30, capture_output=True)

    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-keyout', 'ca.key', '-out', 'ca.crt', '-subj', '/CN=Local test CA')
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'test/server.key',
            '-out', 'server.csr', '-subj', '/CN=fixture')
    (tmp / 'ext.cnf').write_text('subjectAltName=' + ','.join('DNS:' + h for h in hosts) + '\n')
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key',
            '-CAcreateserial', '-out', 'test/server.crt', '-days', '1', '-extfile', 'ext.cnf')
    (files / 'provider.mjs').write_text(provider, encoding='utf-8')
    (tmp / 'sample').write_text('A' * 64 + '\n')
    files.chmod(0o711)
    for path in [tmp / 'sample', tmp / 'ca.crt', *files.iterdir()]:
        path.chmod(0o644)

    def mount(path, dest):
        return ['--mount', f'type=bind,src={path},dst={dest},readonly']

    docker('network', 'create', '--internal', network)
    stack.callback(docker, 'network', 'rm', network)
    assert docker('network', 'inspect', network, '--format', '{{.Internal}}') == 'true'
    proxy = start(stack, 'relay', *common, '-p', '127.0.0.1::8080',
                  base, 'node', '-e', relay, network='bridge')
    docker('network', 'connect', network, proxy)
    port = docker('port', proxy, '8080/tcp').rsplit(':', 1)[1]
    aliases = [arg for h in hosts for arg in ('--network-alias', h)]
    server = start(stack, 'provider', *common, *aliases, *mount(files, '/test'),
                   base, 'node', '/test/provider.mjs')
    assert smoke['inspect'](server) == docker('image', 'inspect', base, '--format', '{{.Id}}')

    markers = ['never_return_this', 'account_number', 'private_note', 'synthetic-service',
               'fioapi.fio.cz/v1/rest/', *(k * 64 for k in 'ABCDEFGHI')]
    expected = ['Ready']
    for name, image in images.items():
        with ExitStack() as scope:
            args = [*common, *mount(tmp / 'ca.crt', '/ca.crt'), '-e', 'NODE_EXTRA_CA_CERTS=/ca.crt']
            if name == 'fio':
                args += [*mount(tmp / 'sample', '/sample'), '-e', 'MCP_UPSTREAM_CREDENTIAL_FILE=/sample']
            http = start(scope, name, *args, '--network-alias', 'target', '-e', 'MCP_ALLOWED_HOSTS=127.0.0.1',
                         '-e', 'MCP_ACCESS_TOKEN=synthetic-service', image, '--http')
            pipe = start(scope, name + '-pipe', *args, image, '--stdio', interactive=True)
            for container in (http, pipe):
                assert smoke['inspect'](container) == image
                assert set(json.loads(docker('inspect', container))[0]['NetworkSettings']['Networks']) == {network}
            assert docker('logs', server).splitlines()[0] == 'Ready'
            run = subprocess.run(['node', '--input-type=module', '-', name, port, pipe],
                                 input=client, text=True, capture_output=True, timeout=90)
            for container in (http, pipe, server):
                logs = subprocess.run(['docker', 'logs', container], check=True,
                                      capture_output=True, text=True, timeout=15)
                assert not any(m in logs.stdout + logs.stderr for m in markers)
            assert not any(m in run.stdout + run.stderr for m in markers)
            if run.returncode:
                raise RuntimeError(run.stderr[-1200:])
            print(run.stdout.strip(), flush=True)
            if name == 'fio':
                expected += ['fio-' + k for k in 'AABCDEFGHI']
            elif name == 'cnb':
                expected += (['cnb-2025-01-0' + d for d in '35458'] + ['cnb-redirect']) * 3
                expected.append('cnb-stall')
            else:
                expected += ['vies-' + n for n in ('100', '200', '301', '600',
                                                   '00111', '00112', '00113', 'redirect')] * 3
                expected.append('vies-stall')
            expected.append('interrupted')
            assert Counter(logs.stdout.splitlines()) == Counter(expected)
            assert docker('inspect', server, '--format', '{{.State.Running}}') == 'true'
assert not docker('ps', '-aq', '--filter', 'name=' + network)
assert not docker('network', 'ls', '-q', '--filter', 'name=' + network)
print('56 calls passed')
PY
```
