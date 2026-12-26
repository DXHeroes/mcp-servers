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
  const run = (cwd, ...names) =>
    execFileSync(process.execPath, [script, out, ...names], { cwd, timeout: 4000, stdio: 'pipe' });
  const move = () => {
    renameSync(out, moved);
    function checkLinks(dir) {
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (file.isDirectory()) checkLinks(join(dir, file.name));
        if (!file.isSymbolicLink()) continue;
        const path = join(file.parentPath, file.name);
        assert.ok(!isAbsolute(readlinkSync(path)));
        const target = realpathSync(path);
        assert.ok(target === moved || target.startsWith(`${moved}/`));
      }
    }
    checkLinks(moved);
    return JSON.parse(readFileSync(join(moved, 'inventory.json')));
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

test('relocated explicit subset imports the same kit instance as Toggl', (t) => {
  const { run, move, moved } = setup(t);
  run(join(import.meta.dirname, '..'), '@dxheroes/mcp-toggl', '@dxheroes/mcp-byzdata');
  const { packages } = move();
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
