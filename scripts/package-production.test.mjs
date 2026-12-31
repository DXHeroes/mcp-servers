import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import test from 'node:test';

const script = join(import.meta.dirname, 'package-production.mjs');
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'portable-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'source');
  const out = join(dir, 'out');
  const moved = join(dir, 'moved');
  const run = (cwd, ...names) => {
    const flags = names[0] === '--library' ? [names.shift()] : [];
    execFileSync(process.execPath, [script, ...flags, out, ...names], {
      cwd,
      timeout: 4000,
      stdio: 'pipe',
    });
  };
  const move = () => {
    renameSync(out, moved);
    const inventory = JSON.parse(readFileSync(join(moved, 'inventory.json')));
    const edges = new Map(inventory.packages.map((p) => [join(moved, p.path), []]));
    function checkLinks(dir) {
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (file.isDirectory()) checkLinks(join(dir, file.name));
        if (!file.isSymbolicLink()) continue;
        const path = join(file.parentPath, file.name);
        assert.ok(!isAbsolute(readlinkSync(path)));
        const target = realpathSync(path);
        assert.ok(target === moved || target.startsWith(`${moved}/`));
        const owner = path.slice(0, path.lastIndexOf('/node_modules/'));
        edges.get(owner).push(target);
      }
    }
    checkLinks(moved);
    const reachable = new Set(
      inventory.packages
        .filter((p) => inventory.roots.includes(p.name))
        .map((p) => join(moved, p.path)),
    );
    for (const dir of reachable) {
      for (const dependency of edges.get(dir)) reachable.add(dependency);
    }
    assert.deepEqual(reachable, new Set(edges.keys()));
    return inventory;
  };
  return { source, out, moved, run, move };
}

function fixture(t) {
  const { source, out, moved, run, move } = setup(t);
  const put = (path, text) => {
    const file = join(source, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  put('package.json', JSON.stringify({ workspaces: ['packages/*'] }));
  function pkg(path, name, extra = {}, version = '1') {
    put(`${path}/package.json`, JSON.stringify({ name, version, license: 'MIT', ...extra }));
    put(`${path}/LICENSE`, 'MIT');
    put(`${path}/index.js`, `module.exports = '${version}'`);
  }
  pkg('packages/a', 'a', {
    files: ['dist', 'LICENSE'],
    dependencies: { b: '1', lib: '1' },
    devDependencies: { dev: '1' },
  });
  put('packages/a/dist/main.js', `console.log(require('lib'), require('b'))`);
  pkg('packages/a/node_modules/dev', 'dev');
  pkg('packages/a/node_modules/lib', 'lib');
  const store = 'node_modules/.bun/b@1/node_modules';
  pkg(`${store}/b`, 'b', {
    dependencies: { a: '1', lib: '2' },
    peerDependencies: { peer: '1', absent: '1' },
    peerDependenciesMeta: { absent: { optional: true } },
    optionalDependencies: { opt: '1', missing: '1' },
  });
  put(
    `${store}/b/index.js`,
    `module.exports = [require('lib'),require('peer'),require('opt')].join(' ')`,
  );
  pkg(`${store}/lib`, 'lib', {}, '2');
  pkg(`${store}/peer`, 'peer');
  pkg(`${store}/opt`, 'opt');
  symlinkSync(join(source, 'packages/a'), join(source, store, 'a'));
  symlinkSync(join(source, store, 'b'), join(source, 'packages/a/node_modules/b'));
  const manifest = (extra) => {
    const file = 'packages/a/package.json';
    put(file, JSON.stringify({ ...JSON.parse(readFileSync(join(source, file))), ...extra }));
  };
  return { source, out, moved, move, store, manifest, pack: () => run(source, 'a') };
}

test('preserves isolated versions, cycles, peers and installed optionals after relocation', (t) => {
  const { source, out, moved, move, pack } = fixture(t);
  mkdirSync(out);
  pack();
  rmSync(source, { recursive: true });
  const { packages } = move();
  assert.deepEqual(packages.map((p) => p.name).sort(), ['a', 'b', 'lib', 'lib', 'opt', 'peer']);
  assert.equal(
    execFileSync(process.execPath, ['dist/main.js'], {
      cwd: moved,
      encoding: 'utf8',
      timeout: 2000,
    }).trim(),
    '1 2 1 1',
  );
});

test('restrictive checkout modes stay private while arbitrary UIDs can read the output', (t) => {
  const { source, out, manifest, pack, move } = fixture(t);
  manifest({ files: ['dist', 'LICENSE', 'schema', 'fixtures'] });
  const root = join(source, 'packages/a');
  for (const file of ['schema/catalog-discovery.schema.json', 'fixtures/bundle.json', 'NOTICE']) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '{}');
  }
  function walk(dir, check) {
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (file.isSymbolicLink()) continue;
      const path = join(dir, file.name);
      check(path, file.isDirectory() || file.name === 'main.js');
      if (file.isDirectory()) walk(path, check);
    }
  }
  walk(source, (path, executable) => chmodSync(path, executable ? 0o700 : 0o600));
  const previous = process.umask(0o077);
  try {
    pack();
  } finally {
    process.umask(previous);
  }
  const mode = (path) => lstatSync(path).mode & 0o777;
  assert.equal(mode(join(root, 'package.json')), 0o600);
  assert.equal(mode(join(root, 'fixtures')), 0o700);
  assert.equal(mode(join(root, 'dist/main.js')), 0o700);
  assert.equal(mode(out), 0o755);
  walk(out, (path, executable) => assert.equal(mode(path), executable ? 0o755 : 0o644, path));
  for (const file of ['schema/catalog-discovery.schema.json', 'fixtures/bundle.json', 'NOTICE'])
    assert.equal(mode(join(out, file)), 0o644);
  assert.equal(lstatSync(join(out, 'index.js'), { throwIfNoEntry: false }), undefined);
  move();
});

for (const [label, damage, pattern] of [
  [
    'a workspace link pointing at an installed dependency',
    ({ source, store }) => {
      const link = join(source, store, 'a');
      rmSync(link);
      symlinkSync(join(source, store, 'lib'), link);
    },
    /workspace.*a/i,
  ],
  ['CLI traversal', ({ manifest }) => manifest({ bin: { a: '../out/dist/main.js' } }), /entry/i],
  [
    'module traversal',
    ({ manifest }) => manifest({ exports: { '.': { import: '../out/dist/main.js' } } }),
    /entry/i,
  ],
  [
    'missing peer',
    ({ source, store }) => rmSync(join(source, store, 'peer'), { recursive: true }),
    /peer/,
  ],
  [
    'missing dependency',
    ({ source }) => rmSync(join(source, 'packages/a/node_modules/lib'), { recursive: true }),
    /lib/,
  ],
  [
    'missing license',
    ({ source, store }) => rmSync(join(source, store, 'lib/LICENSE')),
    /license/i,
  ],
  [
    'missing files',
    ({ source }) => rmSync(join(source, 'packages/a/dist'), { recursive: true }),
    /dist/,
  ],
  [
    'escaping link',
    ({ source }) => symlinkSync('/etc', join(source, 'packages/a/dist/link')),
    /link/,
  ],
  ['nonempty target', ({ out }) => mkdirSync(join(out, 'keep'), { recursive: true }), /empty/],
])
  test(`rejects ${label}`, (t) => {
    const f = fixture(t);
    damage(f);
    assert.throws(f.pack, pattern);
  });

for (const file of ['LICENSE', 'NOTICE']) {
  for (const state of ['missing', 'empty']) {
    test(`rejects ${state} kit ${file} even when omitted from files`, (t) => {
      const { source, run } = setup(t);
      const kit = join(source, 'packages/kit');
      mkdirSync(join(kit, 'dist'), { recursive: true });
      writeFileSync(join(source, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
      writeFileSync(
        join(kit, 'package.json'),
        JSON.stringify({
          name: '@dxheroes/mcp-kit',
          version: '1',
          license: 'Elastic-2.0',
          files: ['dist'],
        }),
      );
      for (const name of ['LICENSE', 'NOTICE']) {
        if (name !== file || state === 'empty')
          writeFileSync(join(kit, name), name === file ? '' : name);
      }
      assert.throws(() => run(source, '@dxheroes/mcp-kit'), new RegExp(file));
    });
  }
}

const root = join(import.meta.dirname, '..');
const runtime = '@dxheroes/mcp-runtime';
const toggl = '@dxheroes/mcp-toggl';

for (const name of [runtime, '@dxheroes/mcp-kit', '@dxheroes/mcp-oauth-template']) {
  test(`library rejects ${name} even alongside a connector`, (t) => {
    const { run } = setup(t);
    assert.throws(() => run(root, '--library', toggl, name), /connector workspace/);
  });
}

test('library accepts only literal true inside connectors', (t) => {
  const { source, run } = setup(t);
  mkdirSync(source);
  writeFileSync(
    join(source, 'package.json'),
    JSON.stringify({ workspaces: ['connectors/*', 'packages/*'] }),
  );
  for (const [dir, mcpPackage] of [
    ['packages/fake', true],
    ['connectors/fake', 'true'],
  ]) {
    mkdirSync(join(source, dir), { recursive: true });
    writeFileSync(join(source, dir, 'package.json'), JSON.stringify({ name: dir, mcpPackage }));
    assert.throws(() => run(source, '--library', dir), /connector workspace/);
  }
});

for (const names of [['@dxheroes/mcp-slack'], [toggl, '@dxheroes/mcp-slack']]) {
  test(`library rejects runtime use outside the CLI: ${names}`, (t) => {
    const { run } = setup(t);
    assert.throws(() => run(root, '--library', ...names), /mcp-slack.*@dxheroes\/mcp-runtime/);
  });
}

for (const [flags, entry, error, nested] of [
  [[], './dist/index.js', /cli.js/],
  [['--library'], './dist/cli.js', /cli.js/],
  [['--library'], './dist/index.js', /Missing kit/],
  [['--library'], './dist/index.js', /example.*@dxheroes\/mcp-runtime/, 'client.cjs'],
  [['--library'], './dist/index.js', /example.*@dxheroes\/mcp-runtime/, 'cli.mjs'],
]) {
  test(`rejects ${error} for ${nested ?? entry} ${flags}`, (t) => {
    const { source, run } = setup(t);
    const dir = join(source, 'connectors/example');
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(source, 'package.json'), JSON.stringify({ workspaces: ['connectors/*'] }));
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'example',
        version: '1',
        license: 'MIT',
        files: ['LICENSE', 'dist'],
        mcpPackage: true,
        exports: { '.': { import: entry } },
      }),
    );
    writeFileSync(join(dir, 'LICENSE'), 'MIT');
    writeFileSync(join(dir, entry), 'export default {}');
    if (nested) {
      mkdirSync(join(dir, 'dist/nested'));
      writeFileSync(join(dir, 'dist/nested', nested), `import('${runtime}')`);
    }
    assert.throws(() => run(source, ...flags, 'example'), error);
  });
}

test('single connector library excludes the CLI closure without changing the source', (t) => {
  const { run, move, moved } = setup(t);
  const source = join(root, 'connectors/toggl');
  const files = [
    'package.json',
    ...readdirSync(join(source, 'dist'))
      .filter((f) => f.startsWith('cli.'))
      .map((f) => `dist/${f}`),
  ];
  const snapshot = () => files.map((file) => readFileSync(join(source, file)));
  const before = snapshot();
  run(root, '--library', toggl);
  const { mode, packages } = move();
  assert.equal(mode, 'library');
  assert.equal(packages[0].path, '.');
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(packages.map((p) => p.name).sort(), [toggl, '@dxheroes/mcp-kit', 'zod'].sort());
  const expected = JSON.parse(before[0]);
  delete expected.bin;
  delete expected.dependencies[runtime];
  assert.deepEqual(JSON.parse(readFileSync(join(moved, 'package.json'))), expected);
  assert.ok(!readdirSync(join(moved, 'dist')).some((f) => f.startsWith('cli.')));
  assert.ok(!lstatSync(join(moved, 'node_modules', runtime), { throwIfNoEntry: false }));
});

test('relocated explicit subset imports the same kit instance as Toggl', (t) => {
  const { run, move, moved } = setup(t);
  run(join(import.meta.dirname, '..'), '@dxheroes/mcp-toggl', '@dxheroes/mcp-byzdata');
  const { packages, mode } = move();
  assert.equal(mode, undefined);
  assert.ok(packages.some((p) => p.name === runtime));
  const boolbase = packages.find((p) => p.name === 'boolbase');
  assert.equal(boolbase.version, '1.0.0');
  assert.equal(boolbase.licenseFile, join(boolbase.path, 'LICENSE'));
  assert.equal(
    createHash('sha256')
      .update(readFileSync(join(moved, boolbase.licenseFile)))
      .digest('hex'),
    'cdf4d87ae0a6c160227263bf4e39a0a10e30e89ae7256e0f7ac7bde0836552c6',
  );
  const kit = packages.find((p) => p.name === '@dxheroes/mcp-kit');
  assert.equal(kit.noticeFile, join(kit.path, 'NOTICE'));
  assert.equal(kit.licenseFile, join(kit.path, 'LICENSE'));
  for (const file of [kit.noticeFile, kit.licenseFile])
    assert.ok(readFileSync(join(moved, file)).length);
  const connectors = packages.filter((p) => p.kitEntry);
  for (const { path, name } of connectors) {
    const dest = join(moved, path);
    const src = join(root, 'connectors', name.slice('@dxheroes/mcp-'.length));
    for (const file of [
      'package.json',
      ...readdirSync(join(src, 'dist'))
        .filter((f) => f.startsWith('cli.'))
        .map((f) => `dist/${f}`),
    ])
      assert.deepEqual(readFileSync(join(dest, file)), readFileSync(join(src, file)));
    assert.ok(lstatSync(join(dest, 'node_modules', runtime)).isSymbolicLink());
  }
  assert.deepEqual(connectors.map((p) => p.name).sort(), [
    '@dxheroes/mcp-byzdata',
    '@dxheroes/mcp-toggl',
  ]);
  assert.ok(
    packages.every(
      (p) =>
        p.license &&
        p.version &&
        p.path &&
        !['vitest', 'typescript', '@modelcontextprotocol/client'].includes(p.name),
    ),
  );
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    for (const {entry,kitEntry,name} of ${JSON.stringify(connectors)}) {
      const {mcpPackage}=await import('./'+entry);
      const {McpServer}=await import('./'+kitEntry);
      assert.equal(name,'@dxheroes/mcp-'+mcpPackage.metadata.id);
      assert.ok(mcpPackage.createServer() instanceof McpServer);
    }
  `,
    ],
    { cwd: moved, timeout: 3000 },
  );
});

test('relocated finance connectors process each response in a fresh worker', {
  timeout: 5000,
}, (t) => {
  const { run, move, moved } = setup(t);
  const ids = ['fio', 'cnb', 'vies'];
  run(root, ...ids.map((id) => `@dxheroes/mcp-${id}`));
  const { packages } = move();
  const entries = ids.map((id) => packages.find((p) => p.name === `@dxheroes/mcp-${id}`).entry);
  const statement = readFileSync(join(root, 'connectors/fio/__tests__/statement.json.txt'), 'utf8');
  execFileSync(process.execPath, ['--input-type=module'], {
    cwd: moved,
    env: {},
    timeout: 3000,
    input: `
      import assert from 'node:assert/strict';
      const entries = ${JSON.stringify(entries)};
      const date = '2025-01-03';
      const vat = { countryCode: 'CZ', vatNumber: '100' };
      const cases = [
        ['fio_get_period', { from: date, to: '2025-01-04' },
          new Response(${JSON.stringify(statement)}), 'closingBalance', '-10.50'],
        ['cnb_convert_to_czk', { date, currency: 'PHP', amount: '200' },
          Response.json({ rates: [{ validFor: date, currencyCode: 'PHP', amount: 100, rate: 42.045 }] }),
          'amountCzk', '84.09'],
        ['vies_check_vat', vat,
          Response.json({ ...vat, valid: true, requestDate: date + 'T12:00:00Z' }), 'valid', true],
      ];
      let workers = 0;
      process.on('worker', () => workers++);
      for (const [i, [name, query, response, field, expected]] of cases.entries()) {
        globalThis.fetch = async () => response;
        const { mcpPackage } = await import('./' + entries[i]);
        const server = mcpPackage.createServer(i === 0 ? { apiKey: 'g'.repeat(64) } : null);
        await server.initialize();
        const result = await server.callTool(name, query);
        assert.equal(result.structuredContent[field], expected, name);
        assert.equal(workers, i + 1, name);
        await server.close();
      }
    `,
  });
});

test('relocated finance connectors report a full local queue and recover', {
  timeout: 5000,
}, async (t) => {
  const { run, move, moved } = setup(t);
  const ids = ['fio', 'cnb', 'vies'];
  run(root, ...ids.map((id) => `@dxheroes/mcp-${id}`));
  const { packages } = move();
  const load = (id) => {
    const pkg = packages.find((p) => p.name === `@dxheroes/mcp-${id}`);
    return import(join(moved, pkg.path, 'dist/index.js'));
  };
  const { runWorker } = await load('provider-json');
  const [fio, cnb, vies] = await Promise.all(
    ids.map(async (id) => {
      const { mcpPackage } = await load(id);
      const server = mcpPackage.createServer(id === 'fio' ? { apiKey: 'g'.repeat(64) } : null);
      await server.initialize();
      t.after(() => server.close());
      return server;
    }),
  );
  const date = '2025-01-03';
  const vat = { countryCode: 'CZ', vatNumber: '00100' };
  const statement = readFileSync(join(root, 'connectors/fio/__tests__/statement.json.txt'));
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    switch (new URL(url).hostname) {
      case 'fioapi.fio.cz':
        return new Response(statement);
      case 'api.cnb.cz':
        return Response.json({
          rates: [{ validFor: date, currencyCode: 'EUR', amount: 1, rate: 24.11 }],
        });
      case 'ec.europa.eu':
        return Response.json({ ...vat, valid: true, requestDate: `${date}T12:00:00Z` });
      default:
        assert.fail('Unexpected provider');
    }
  });
  const bank = () => fio.callTool('fio_get_statement', { year: 2025, id: 7 });
  const check = () => vies.callTool('vies_check_vat', vat);
  const job = new URL('../packages/provider-json/__tests__/job.mjs', import.meta.url);
  const gate = new Int32Array(new SharedArrayBuffer(8));
  // Reserve both slots and all eight waiting positions before yielding.
  const jobs = Array.from({ length: 10 }, () => runWorker(job, gate.buffer));
  let refused;
  let dispatches;
  try {
    const results = await Promise.all([
      bank(),
      cnb.callTool('cnb_convert_to_czk', { date, currency: 'EUR', amount: '1' }),
      check(),
    ]);
    refused = (await bank()).structuredContent.code;
    dispatches = fetch.mock.callCount();
    assert.deepEqual(
      results,
      [30, 60, 60].map((retryAfterSeconds) => {
        const structuredContent = {
          code: 'SERVICE_BUSY',
          message: 'The local response queue is full. Try again later.',
          retryable: true,
          retryAfterSeconds,
        };
        return {
          isError: true,
          structuredContent,
          content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
        };
      }),
    );
  } finally {
    Atomics.store(gate, 1, 1);
    Atomics.notify(gate, 1);
    await Promise.all(jobs);
  }
  assert.equal(Atomics.load(gate, 0), 10);
  const retry = (await bank()).structuredContent;
  assert.deepEqual(
    { dispatches, refused, balance: retry.closingBalance, error: retry.code },
    { dispatches: 0, refused: 'SERVICE_BUSY', balance: '-10.50', error: undefined },
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal((await bank()).structuredContent.code, 'RATE_LIMITED');
  assert.equal((await check()).structuredContent.valid, true);
});

test('relocated finance connectors share capacity across workers and stalled headers', {
  timeout: 5000,
}, async (t) => {
  const { run, move, moved } = setup(t);
  run(root, '@dxheroes/mcp-cnb', '@dxheroes/mcp-vies');
  const { packages } = move();
  const load = (id) => {
    const pkg = packages.find((p) => p.name === `@dxheroes/mcp-${id}`);
    return import(join(moved, pkg.path, 'dist/index.js'));
  };
  const { runWorker } = await load('provider-json');
  const cnb = (await load('cnb')).mcpPackage.createServer(null);
  const vies = (await load('vies')).mcpPackage.createServer(null);
  await Promise.all([cnb.initialize(), vies.initialize()]);
  t.after(() => Promise.all([cnb.close(), vies.close()]));
  const late = Promise.withResolvers();
  const failure = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (new URL(url).hostname === 'ec.europa.eu') return new Response(null, { status: 503 });
    return new Promise(() => {});
  });
  fetch.mock.mockImplementationOnce(() => late.promise);
  fetch.mock.mockImplementationOnce(() => failure.promise, 1);
  const probe = async () =>
    (await vies.callTool('vies_check_vat', { countryCode: 'CZ', vatNumber: '100' }))
      .structuredContent.code;
  const job = new URL('../packages/provider-json/__tests__/job.mjs', import.meta.url);
  const gate = new Int32Array(new SharedArrayBuffer(8));
  const queued = new AbortController();
  const workers = [runWorker(job, gate.buffer), runWorker(job, gate.buffer)];
  const waiting = assert.rejects(runWorker(job, gate.buffer, queued.signal), /Processing failed/);
  const stop = new AbortController();
  const replace = new AbortController();
  const download = (signal) =>
    cnb.callTool('cnb_convert_to_czk', { currency: 'EUR', amount: '1' }, { signal });
  const initial = Array.from({ length: 7 }, () => download(stop.signal));
  const replacements = [];
  try {
    assert.equal(await probe(), 'SERVICE_BUSY');
    assert.equal(fetch.mock.callCount(), 7);
    stop.abort();
    for (const result of await Promise.all(initial))
      assert.equal(result.structuredContent.code, 'CANCELLED');
    for (let i = 0; i < 7; i++) replacements.push(download(replace.signal));
    await Promise.resolve();
    assert.equal(fetch.mock.callCount(), 14);
    const cancel = t.mock.fn();
    late.resolve(new Response(new ReadableStream({ cancel })));
    failure.reject(new Error('late'));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(cancel.mock.callCount(), 1);
    assert.equal(await probe(), 'SERVICE_BUSY');
    assert.equal(fetch.mock.callCount(), 14);
    queued.abort();
    await waiting;
    assert.equal(await probe(), 'UPSTREAM_UNAVAILABLE');
    assert.equal(fetch.mock.callCount(), 15);
  } finally {
    queued.abort();
    stop.abort();
    replace.abort();
    Atomics.store(gate, 1, 1);
    Atomics.notify(gate, 1);
    await Promise.all([...workers, waiting, ...initial, ...replacements]);
  }
  assert.equal(Atomics.load(gate, 0), 2);
});

function canonical(_key, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]]),
  );
}

const counts = {
  'abra-flexi': 30,
  byzdata: 9,
  fakturoid: 45,
  'gemini-deep-research': 2,
  merk: 23,
  postgres: 2,
  toggl: 37,
};
const toolNames = JSON.parse(readFileSync(join(root, 'fixtures/image-tools.json')));
// Captured from the standalone distribution. Keep tool-level digests so a failure
// identifies the changed definition without checking in every generated schema.
const reference = JSON.parse(readFileSync(join(import.meta.dirname, 'connector-contracts.json')));

for (const mode of ['standalone', 'library']) {
  test(`${mode} exposes the reviewed contracts after relocation`, { timeout: 5000 }, (t) => {
    const { run, move, moved } = setup(t);
    const names = Object.keys(counts).map((id) => `@dxheroes/mcp-${id}`);
    const library = mode === 'library';
    run(root, ...(library ? ['--library'] : []), ...names);
    const inventory = move();
    assert.ok(!moved.startsWith(`${root}/`));
    assert.deepEqual(inventory.roots, names);
    assert.equal(inventory.mode, library ? 'library' : undefined);
    assert.equal(
      inventory.packages.some((p) => p.name === runtime),
      !library,
    );
    const { overrides } = JSON.parse(readFileSync(join(root, 'package.json')));
    for (const { name, version, path } of inventory.packages) {
      const packed = JSON.parse(readFileSync(join(moved, path, 'package.json')));
      assert.equal(name, packed.name, `${path} in inventory.json`);
      assert.equal(version, packed.version, `${name} in inventory.json`);
      if (Object.hasOwn(overrides, name)) {
        assert.equal(packed.version, overrides[name], `${name} in ${path}`);
      }
    }
    for (const { path, name } of inventory.packages.filter((p) => names.includes(p.name))) {
      const dir = join(moved, path);
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json')));
      assert.equal(Object.hasOwn(manifest, 'bin'), !library, name);
      assert.equal(Object.hasOwn(manifest.dependencies, runtime), !library, name);
      assert.equal(
        readdirSync(join(dir, 'dist')).some((file) => file.startsWith('cli.')),
        !library,
        name,
      );
    }
    const contracts = JSON.parse(
      execFileSync(process.execPath, ['--permission', '--allow-fs-read=.', '--input-type=module'], {
        cwd: moved,
        env: {},
        timeout: 3000,
        input: readFileSync(join(import.meta.dirname, 'inspect-connectors.mjs')),
      }),
    );
    assert.deepEqual(Object.keys(contracts).sort(), Object.keys(counts).sort());
    assert.equal(contracts.postgres.defaultToolPermissions.destructive, 'BLOCKED');
    for (const action of ['create', 'update']) {
      const tool = contracts['abra-flexi'].tools.find(
        (t) => t.name === `flexi_${action}_received_invoice`,
      );
      const { cisObj, cisDosle } = tool.inputSchema.properties;
      assert.equal(cisObj.description, 'Order number');
      assert.equal(cisDosle.description, 'Supplier invoice number');
    }
    for (const [id, { tools, ...details }] of Object.entries(contracts)) {
      const { tools: digests, ...expected } = reference[id];
      assert.deepEqual(details, expected);
      assert.equal(tools.length, counts[id], id);
      assert.deepEqual(tools.map((t) => t.name).sort(), toolNames[`${id}/mcp`]);
      for (const tool of tools) {
        const digest = createHash('sha256').update(JSON.stringify(tool, canonical)).digest('hex');
        assert.equal(
          digest,
          digests[tool.name],
          `${id}/${tool.name}: ${JSON.stringify(tool, null, 2)}`,
        );
      }
    }
  });
}

test('all build stages pin Bun and runtime stages stay on Node', () => {
  for (const file of [
    'Dockerfile.connector',
    'Dockerfile.catalog',
    'Dockerfile.bundle',
    'templates/typescript-crm/Dockerfile',
  ]) {
    const text = readFileSync(join(import.meta.dirname, '..', file), 'utf8');
    assert.match(text, /oven\/bun:1\.5\.0-alpine@sha256:[a-f0-9]{64}/);
    assert.match(text, /bun install --frozen-lockfile --ignore-scripts/);
    const runtime = text.slice(text.lastIndexOf('FROM '));
    assert.match(runtime, /^FROM node:22-alpine@sha256:[a-f0-9]{64}/);
    assert.match(runtime, /USER 65532:65532/);
    assert.doesNotMatch(runtime, /\bbun\b|\binstall\b/);
    if (file.startsWith('templates/')) {
      const build = text.slice(0, text.lastIndexOf('FROM '));
      assert.match(build, /WORKDIR \/app\nCOPY LICENSE \.\/LICENSE\n/);
      assert.match(build, /chmod -R a\+rX,go-w \/app/);
      assert.match(runtime, /COPY --from=build \/app \/app/);
    }
  }
});
