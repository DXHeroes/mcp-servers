import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

// Neither dependency resolution nor build outputs may leak in from the workspace.
const cwd = mkdtempSync(join(tmpdir(), 'standalone-crm-'));
try {
  cpSync(new URL('../templates/typescript-crm/', import.meta.url), cwd, {
    recursive: true,
    filter: (path) => !['node_modules', 'dist', '.env', '.git'].includes(basename(path)),
  });
  const bun = (...args) => execFileSync('bun', args, { cwd, stdio: 'inherit' });
  bun('install', '--frozen-lockfile', '--ignore-scripts');
  bun('run', 'test');
  bun('run', 'build');
  bun('run', 'validate');
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
