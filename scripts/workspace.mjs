import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, normalize } from 'node:path';

const task = process.argv[2];
if (!['test', 'typecheck'].includes(task)) throw new Error(`Unknown workspace task: ${task}`);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const patterns = read('package.json').workspaces.map((path) => `${path}/package.json`);
const projects = globSync(patterns).map(dirname).sort();
const references = read('tsconfig.json')
  .references.map(({ path }) => normalize(path))
  .sort();
if (!projects.length || JSON.stringify(projects) !== JSON.stringify(references)) {
  throw new Error(`Workspace and build differ: ${projects.join(', ')} vs ${references.join(', ')}`);
}

// Registry fixtures reject symlink ancestors, including macOS's /var -> /private/var.
const env = { ...process.env, TMPDIR: realpathSync(tmpdir()) };
for (const cwd of projects) {
  if (!read(`${cwd}/package.json`).scripts?.test) throw new Error(`${cwd}: missing test script`);
  const args =
    task === 'test' ? ['run', 'test'] : ['run', 'tsc', '--noEmit', '-p', 'tsconfig.test.json'];
  console.log(`${task}: ${cwd}`);
  const result = spawnSync('bun', args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
