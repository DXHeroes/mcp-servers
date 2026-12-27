// From the workspace root after frozen install and build:
// node scripts/package-production.mjs [--library] OUTPUT WORKSPACE_NAME [WORKSPACE_NAME ...]
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  globSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

const root = realpathSync('.');
const library = process.argv[2] === '--library';
const [output, ...names] = process.argv.slice(library ? 3 : 2);
const read = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const workspaces = new Map();
for (const file of globSync(read(root).workspaces.map((pattern) => `${pattern}/package.json`))) {
  const dir = realpathSync(dirname(file));
  const { name } = read(dir);
  if (workspaces.has(name) || !dir.startsWith(root + sep))
    throw new Error(`Invalid workspace ${name}`);
  workspaces.set(name, dir);
}
if (
  !output ||
  !names.length ||
  new Set(names).size !== names.length ||
  names.some((name) => !workspaces.has(name))
)
  throw new Error('Expected an output directory and distinct known workspace names');
function isConnector(dir, pkg) {
  return dirname(dir) === join(root, 'connectors') && pkg.mcpPackage === true;
}
if (library) {
  for (const name of names) {
    const dir = workspaces.get(name);
    if (!isConnector(dir, read(dir))) throw new Error(`Expected a connector workspace: ${name}`);
  }
}
mkdirSync(output, { recursive: true });
const out = realpathSync(output);
if (readdirSync(out).length) throw new Error('Expected empty output directory');

function required(dir, file) {
  const path = resolve(dir, file);
  if (!path.startsWith(dir + sep)) throw new Error(`File outside package: ${file}`);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size) throw new Error(`Invalid required file ${file} in ${dir}`);
  return relative(out, path);
}

function entry(dir, file) {
  if (typeof file !== 'string' || !file.startsWith('./dist/') || file.split('/').includes('..'))
    throw new Error(`Invalid package entry ${file} in ${dir}`);
  return required(dir, file);
}

function licenseFile(dir, pkg) {
  // The npm tarball omits the ISC notice. Vendored verbatim from:
  // https://raw.githubusercontent.com/fb55/boolbase/be0bcd8a4e917a0a5895e95b523fbbed05a64871/LICENSE
  if (pkg.name === 'boolbase' && pkg.version === '1.0.0' && pkg.license === 'ISC') {
    copyFileSync(
      new URL('./licenses/boolbase-1.0.0.LICENSE', import.meta.url),
      join(dir, 'LICENSE'),
    );
    return required(dir, 'LICENSE');
  }
  const file = readdirSync(dir).find((name) => /^licen[cs]e(?:$|[.-])/i.test(name));
  if (file) return required(dir, file);
  // pg-types, pgpass and data-uri-to-buffer ship the MIT text inline.
  if (
    pkg.license === 'MIT' &&
    lstatSync(join(dir, 'README.md'), { throwIfNoEntry: false })?.isFile() &&
    readFileSync(join(dir, 'README.md'), 'utf8').includes(
      'Permission is hereby granted, free of charge',
    )
  )
    return required(dir, 'README.md');
  throw new Error(`Missing license for ${pkg.name}`);
}

function copyPackage(src, dest, pkg, workspace) {
  const omitCli = library && workspace && isConnector(src, pkg);
  const files = workspace ? new Set(['package.json', ...pkg.files]) : new Set(readdirSync(src));
  if (workspace) {
    for (const file of readdirSync(src)) if (/^(license|notice)\b/i.test(file)) files.add(file);
    if (!files.has('dist') || !files.has('LICENSE'))
      throw new Error(`Missing dist or LICENSE for ${pkg.name}`);
  }
  for (const file of files) {
    if (file === 'node_modules') continue;
    if (!file || basename(file) !== file || file === '.' || file === '..')
      throw new Error(`Invalid file ${file}`);
    cpSync(join(src, file), join(dest, file), {
      recursive: true,
      filter: (path) => {
        if (basename(path) === 'node_modules') return false;
        if (lstatSync(path).isSymbolicLink()) throw new Error(`Unexpected link ${path}`);
        if (omitCli && dirname(path) === join(src, 'dist') && basename(path).startsWith('cli.'))
          return false;
        return true;
      },
    });
  }
  if (omitCli) {
    const dist = join(dest, 'dist');
    for (const file of readdirSync(dist, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !/\.[cm]?js$/.test(file.name)) continue;
      const path = join(file.parentPath, file.name);
      if (readFileSync(path, 'utf8').includes('@dxheroes/mcp-runtime'))
        throw new Error(`${pkg.name} references @dxheroes/mcp-runtime in ${relative(dest, path)}`);
    }
    // Traverse the same dependency edges that the staged manifest declares.
    delete pkg.bin;
    for (const deps of [
      pkg.dependencies,
      pkg.optionalDependencies,
      pkg.peerDependencies,
      pkg.peerDependenciesMeta,
    ])
      delete deps?.['@dxheroes/mcp-runtime'];
    writeFileSync(join(dest, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  } else if (workspace) {
    for (const bin of Object.values(pkg.bin ?? {})) entry(dest, bin);
    if (pkg.mcpPackage || ['@dxheroes/mcp-catalog', '@dxheroes/mcp-bundle'].includes(pkg.name))
      required(dest, 'dist/cli.js');
    if (pkg.name === '@dxheroes/mcp-catalog')
      for (const file of ['catalog-discovery.schema.json', 'LICENSE', 'NOTICE'])
        required(dest, `schema/${file}`);
    if (pkg.name === '@dxheroes/mcp-bundle') {
      required(dest, 'dist/fixture.js');
      for (const file of ['bundle.json', 'express.mjs', 'python.py', 'requirements.lock'])
        required(dest, `fixtures/${file}`);
    }
  }
}

// Bun links workspace dependencies locally, and store dependencies beside
// the package in its own isolated node_modules. Never fall back to root tools.
function dependency(src, name, workspace, optional) {
  if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) throw new Error(`Invalid dependency ${name}`);
  const candidates = [join(src, 'node_modules', name)];
  if (!workspace) {
    const parent = dirname(src);
    const modules = basename(parent).startsWith('@') ? dirname(parent) : parent;
    if (basename(modules) === 'node_modules') candidates.push(join(modules, name));
  }
  for (const path of candidates) {
    if (!lstatSync(path, { throwIfNoEntry: false })) continue;
    const target = realpathSync(path);
    if (workspaces.has(name)) {
      if (target !== workspaces.get(name)) throw new Error(`Wrong workspace target for ${name}`);
    } else if (
      !target.startsWith(root + sep) ||
      !relative(root, target).split(sep).includes('node_modules')
    )
      throw new Error(`Unexpected dependency path ${target}`);
    return target;
  }
  if (!optional) throw new Error(`Missing dependency ${name} of ${src}`);
}

// Real paths distinguish versions and peer contexts; register before recursion for cycles.
const records = new Map();
function visit(src) {
  if (records.has(src)) return records.get(src);
  const pkg = read(src);
  const { name, version, license } = pkg;
  if (!name || !version || !license) throw new Error(`Missing name, version or license in ${src}`);
  const workspace = workspaces.get(name) === src;
  const path = names.length === 1 && !records.size ? '.' : `.packages/${records.size}`;
  const dest = join(out, path);
  mkdirSync(dest, { recursive: true });
  copyPackage(src, dest, pkg, workspace);
  const record = { name, version, path, license, licenseFile: licenseFile(dest, pkg) };
  if (name === '@dxheroes/mcp-kit') {
    record.licenseFile = required(dest, 'LICENSE');
    record.noticeFile = required(dest, 'NOTICE');
  }
  if (workspace && (pkg.mcpPackage || pkg.exports))
    record.entry = entry(dest, pkg.exports?.['.']?.import);
  records.set(src, record);
  for (const id of Object.keys({
    ...pkg.dependencies,
    ...pkg.peerDependencies,
    ...pkg.optionalDependencies,
  }).sort()) {
    const optional =
      Object.hasOwn(pkg.optionalDependencies ?? {}, id) ||
      (!Object.hasOwn(pkg.dependencies ?? {}, id) &&
        pkg.peerDependenciesMeta?.[id]?.optional === true);
    const target = dependency(src, id, workspace, optional);
    if (!target) continue;
    const child = visit(target);
    const link = join(dest, 'node_modules', id);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(relative(dirname(link), join(out, child.path)), link, 'dir');
    if (workspace && pkg.mcpPackage && id === '@dxheroes/mcp-kit') record.kitEntry = child.entry;
  }
  if (workspace && pkg.mcpPackage && !record.kitEntry) throw new Error(`Missing kit for ${name}`);
  return record;
}
for (const name of names) visit(workspaces.get(name));
const inventory = { roots: names, packages: [...records.values()] };
if (library) inventory.mode = 'library';
writeFileSync(join(out, 'inventory.json'), `${JSON.stringify(inventory, null, 2)}\n`);
// Normalize only the staged copies. Recursive chmod skips links; X preserves executable intent.
execFileSync('chmod', ['-R', 'a+rX,go-w', out]);
