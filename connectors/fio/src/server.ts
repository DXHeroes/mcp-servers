import { createHash } from 'node:crypto';
import {
  callSignal,
  checkToolCallDeadline,
  McpServer,
  type McpTool,
  RateLimitQueueRefusedError,
  type ToolCallContext,
  trackToolCleanup,
  withToolCallDeadline,
} from '@dxheroes/mcp-kit';
import { readLimitedText, withWorkerSlot } from '@dxheroes/mcp-provider-json';
import { callError, failure, statusError } from './errors.js';
import { pathFor, tools } from './query.js';

const cooldownMs = 30000;
// Token fingerprints only. Infinity means fetch is still waiting for headers.
const blockedUntil = new Map<string, number>();

function checkCooldown(key: string) {
  const now = performance.now();
  for (const [fingerprint, expiry] of blockedUntil) {
    if (expiry <= now) blockedUntil.delete(fingerprint);
  }
  const expiry = blockedUntil.get(key);
  if (expiry !== undefined)
    throw new RateLimitQueueRefusedError(Math.min(cooldownMs, expiry - now));
}

async function fetchStatement(key: string, url: string) {
  const signal = callSignal();
  // An aborted fetch can settle late or never. Start the cooldown exactly once.
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    blockedUntil.set(key, performance.now() + cooldownMs);
  };
  checkToolCallDeadline();
  signal?.addEventListener('abort', finish, { once: true });
  blockedUntil.set(key, Infinity);
  try {
    return await fetch(url, { method: 'GET', redirect: 'error', signal });
  } finally {
    signal?.removeEventListener('abort', finish);
    finish();
  }
}
const validToken = (token?: string): token is string =>
  !!token && /^[A-Za-z0-9._~-]{64}$/.test(token);
export class FioServer extends McpServer {
  constructor(private readonly token?: string) {
    super();
  }
  async initialize() {}
  override async validate() {
    return validToken(this.token)
      ? { valid: true }
      : { valid: false, error: 'A valid Fio read-only token is required.' };
  }
  async listResources() {
    return [];
  }
  async readResource(): Promise<never> {
    throw new Error('No resources available.');
  }
  async listTools(): Promise<McpTool[]> {
    return tools.map((t) => ({
      ...t,
      annotations: { readOnlyHint: true, destructiveHint: false },
    }));
  }
  async callTool(name: string, args: unknown, context?: ToolCallContext) {
    try {
      return await withToolCallDeadline(
        20000,
        async () => {
          const tool = tools.find((t) => t.name === name);
          if (!tool) return failure('UNKNOWN_TOOL', 'Choose a listed Fio tool.');
          const q = tool.inputSchema.safeParse(args).data;
          if (!q)
            return failure(
              'INVALID_INPUT',
              'Check the request fields. A summary cannot include paging parameters.',
            );
          if (!validToken(this.token))
            return failure('INVALID_TOKEN', 'Configure a 64-character Fio read-only token.');
          const token = this.token;
          const key = createHash('sha256').update(token).digest('hex');
          checkCooldown(key);
          return withWorkerSlot(callSignal(), async (runWorker) => {
            const response = await fetchStatement(key, pathFor(q, token));
            if (response.status !== 200) {
              trackToolCleanup(response.body?.cancel());
              return statusError(response.status);
            }
            const text = await readLimitedText(
              response,
              16 * 1024 * 1024,
              callSignal(),
              trackToolCleanup,
            );
            checkToolCallDeadline();
            const result = await runWorker(new URL('../dist/worker.js', import.meta.url), {
              text,
              q,
              token,
            });
            checkToolCallDeadline();
            return result;
          });
        },
        context,
      );
    } catch (error) {
      return callError(error, context?.signal.aborted ?? false);
    }
  }
}
