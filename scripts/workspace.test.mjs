import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const root = join(import.meta.dirname, '..');
const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));

function sourceMapResolution() {
  const vitest = createRequire(import.meta.resolve('vitest'));
  const vite = createRequire(vitest.resolve('vite'));
  const postcss = createRequire(vite.resolve('postcss'));
  const range = postcss('postcss/package.json').dependencies['source-map-js'];
  const { version } = postcss('source-map-js/package.json');
  return { range, version };
}

test('PostCSS under Vite resolves a compatible source-map-js', () => {
  const { range, version } = sourceMapResolution();
  const check = spawnSync(
    'bun',
    ['-e', 'console.log(Bun.semver.satisfies(...process.argv.slice(1)))', '--', version, range],
    { encoding: 'utf8', timeout: 4000 },
  );
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stdout.trim(), 'true', `PostCSS requires ${range}, found ${version}`);
});

test('Bun selects all projects including OAuth and excludes standalone CRM', () => {
  const pkg = read('package.json');
  assert.equal(pkg.packageManager, 'bun@1.5.0');
  assert.deepEqual(pkg.workspaces, ['packages/*', 'connectors/*', 'templates/typescript-oauth']);
  assert.deepEqual(pkg.overrides, {
    zod: '4.6.7',
    '@hono/node-server': '2.1.6',
    hono: '4.13.28',
    'cross-spawn': '7.1.2',
    vite: '8.3.8',
    ws: '8.23.1',
    'css-what': '8.1.0',
    domutils: '4.1.2',
    parse5: '8.1.1',
  });
  assert.deepEqual(pkg.patchedDependencies, {
    'domutils@4.1.2': 'patches/domutils@4.1.2.patch',
  });
  assert.deepEqual(pkg.trustedDependencies, []);
  const crm = read('templates/typescript-crm/package.json');
  assert.equal(crm.packageManager, pkg.packageManager);
  assert.deepEqual(crm.trustedDependencies, []);
  assert.deepEqual(crm.overrides, {
    esbuild: '0.28.1',
    '@hono/node-server': '2.1.6',
    hono: '4.13.28',
    'cross-spawn': '7.1.2',
    zod: '4.6.7',
  });
  const refs = read('tsconfig.json').references;
  const paths = refs.map(({ path }) => path.replace(/^\.\//, ''));
  for (const path of [
    ...['bundle', 'catalog', 'graph', 'kit', 'provider-json', 'runtime'].map(
      (id) => `packages/${id}`,
    ),
    ...[
      'abra-flexi',
      'byzdata',
      'cnb',
      'fakturoid',
      'fio',
      'gemini-decisions',
      'gemini-deep-research',
      'google',
      'merk',
      'microsoft-teams',
      'outlook',
      'postgres',
      'slack',
      'toggl',
      'vies',
    ].map((id) => `connectors/${id}`),
    'templates/typescript-oauth',
  ]) {
    assert.ok(paths.includes(path), path);
    const name = path === 'templates/typescript-oauth' ? 'oauth-template' : path.split('/').at(-1);
    assert.equal(read(`${path}/package.json`).name, `@dxheroes/mcp-${name}`);
  }
  for (const [prefix, manifest, projects] of [
    ['', pkg, paths],
    ['templates/typescript-crm/', crm, []],
  ]) {
    const { config: lock, error } = ts.readConfigFile(
      join(root, prefix, 'bun.lock'),
      ts.sys.readFile,
    );
    assert.equal(error, undefined);
    assert.deepEqual(Object.keys(lock.workspaces).sort(), ['', ...projects].sort());
    for (const project of projects)
      assert.equal(lock.workspaces[project].name, read(`${project}/package.json`).name);
    assert.deepEqual(lock.trustedDependencies, []);
    assert.deepEqual(lock.overrides, manifest.overrides);
    assert.deepEqual(lock.patchedDependencies, manifest.patchedDependencies);
    const pins = { ...manifest.overrides };
    if (manifest.devDependencies.vitest) {
      pins.vitest = manifest.devDependencies.vitest;
      pins['@vitest/mocker'] = pins.vitest;
      pins['source-map-js'] = sourceMapResolution().version;
    }
    for (const [name, version] of Object.entries(pins)) {
      const expected = `${name}@${version}`;
      assert.equal(lock.packages[name][0], expected);
      for (const [key, [id]] of Object.entries(lock.packages)) {
        if (id.startsWith(`${name}@`)) assert.equal(id, expected, `${prefix}${key}`);
      }
    }
  }
});

test('all workflows install pinned Bun and keep Node 22', () => {
  for (const file of [
    '.github/workflows/ci.yml',
    '.github/workflows/release.yml',
    'templates/typescript-crm/.github/workflows/image.yml',
  ]) {
    const workflow = readFileSync(join(root, file), 'utf8');
    assert.ok(
      /oven-sh\/setup-bun@[a-f0-9]{40}\s+with:\s+bun-version: '1\.5\.0'/.test(workflow),
      file,
    );
    assert.match(workflow, /node-version: '22'/);
    assert.match(workflow, /bun install --frozen-lockfile --ignore-scripts/);
    assert.doesNotMatch(workflow, /\b(?:pnpm|npm)\b/);
  }
});

test('CI requires its disposable loopback database for the full workspace check', () => {
  const { parse } = createRequire(join(root, 'packages/catalog/package.json'))('yaml');
  const workflow = parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'));
  const job = workflow.jobs.check;
  const step = job.steps.find(({ run }) => run === 'bun run check');
  assert.ok(step);
  const env = { ...workflow.env, ...job.env, ...step.env };
  assert.equal(env.POSTGRES_TEST_REQUIRED, 'true', 'CI must fail when PostgreSQL is unavailable');
  assert.equal(env.POSTGRES_TEST_HOST, '127.0.0.1');
  const db = job.services.postgres;
  assert.match(db.image, /^postgres:17-alpine@sha256:[a-f0-9]{64}$/);
  assert.deepEqual(db.ports, ['127.0.0.1::5432']);
  assert.equal(env.POSTGRES_TEST_PORT, `\${{ job.services.postgres.ports['5432'] }}`);
  assert.equal(env.POSTGRES_TEST_USER, db.env.POSTGRES_USER ?? 'postgres');
  assert.equal(env.POSTGRES_TEST_PASSWORD, db.env.POSTGRES_PASSWORD);
  // The single-character-class password case skips other values.
  assert.equal(env.POSTGRES_TEST_PASSWORD, 'postgres');
});

function fixture(t) {
  const cwd = mkdtempSync(join(root, '.workspace-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const projects = ['packages/a', 'packages/b', 'packages/c'];
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
  const references = (paths) =>
    writeFileSync(
      join(cwd, 'tsconfig.json'),
      JSON.stringify({ references: paths.map((path) => ({ path })) }),
    );
  references(projects);
  for (const path of projects) {
    mkdirSync(join(cwd, path), { recursive: true });
    writeFileSync(join(cwd, path, 'tsconfig.test.json'), '{}');
    writeFileSync(
      join(cwd, path, 'package.json'),
      JSON.stringify({ name: path.slice(-1), scripts: { test: 'node test.cjs' } }),
    );
    writeFileSync(
      join(cwd, path, 'test.cjs'),
      `console.log('ran:${path}', process.versions.node); process.exit(${path === 'packages/b' ? 7 : 0})`,
    );
  }
  const run = () =>
    spawnSync(process.execPath, [join(root, 'scripts/workspace.mjs'), 'test'], {
      cwd,
      encoding: 'utf8',
      timeout: 4000,
    });
  return { cwd, run, references };
}

test('Vitest workers actually execute in Node 22', (t) => {
  const { cwd, run } = fixture(t);
  const dir = join(cwd, 'packages/a');
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'a', scripts: { test: 'vitest run' } }),
  );
  writeFileSync(
    join(dir, 'runtime.test.mjs'),
    `import { test, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
test('runtime', () => {
  expect(process.versions.bun).toBeUndefined();
  expect(process.versions.node.split('.')[0]).toBe('22');
  writeFileSync('worker-version',process.versions.node);
});`,
  );
  const result = run();
  assert.equal(result.status, 7, result.stderr);
  assert.equal(readFileSync(join(dir, 'worker-version'), 'utf8'), process.versions.node);
});

test('runs scripts serially with Node 22 and stops at first failure', (t) => {
  const result = fixture(t).run();
  assert.equal(result.status, 7, result.stderr);
  assert.match(result.stdout, /ran:packages\/a 22\..*ran:packages\/b 22\./s);
  assert.doesNotMatch(result.stdout, /ran:packages\/c/);
});

test('rejects a new workspace omitted from the build', (t) => {
  const { run, references } = fixture(t);
  references(['packages/a', 'packages/b']);
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /packages\/c/);
});
