import {
  callSignal,
  checkToolCallDeadline,
  McpServer,
  type McpTool,
  type ToolCallContext,
  trackToolCleanup,
  withToolCallDeadline,
} from '@dxheroes/mcp-kit';
import {
  ResponseReadError,
  readLimitedText,
  WorkerQueueFullError,
  withWorkerSlot,
} from '@dxheroes/mcp-provider-json';
import { failure, tools } from './rates.js';

export { limitResult } from './rates.js';

const prague = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' });

function unavailable() {
  return failure('UPSTREAM_UNAVAILABLE', 'Could not retrieve rates from CNB.', 60);
}

async function lookup(name: string, args: unknown) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return failure('UNKNOWN_TOOL', 'Choose a listed CNB tool.');
  const query = tool.inputSchema.safeParse(args).data;
  if (!query)
    return failure(
      'INVALID_INPUT',
      'Check the date (YYYY-MM-DD), three-letter currency and decimal amount. Omit unknown fields.',
    );
  const requestedDate = query.date ?? prague.format(new Date());
  return withWorkerSlot(callSignal(), async (runWorker) => {
    checkToolCallDeadline();
    const response = await fetch(
      `https://api.cnb.cz/cnbapi/exrates/daily?date=${requestedDate}&lang=EN`,
      {
        method: 'GET',
        redirect: 'error',
        signal: callSignal(),
      },
    );
    if (response.status !== 200) {
      trackToolCleanup(response.body?.cancel());
      if (response.status === 429) return failure('RATE_LIMITED', 'CNB is limiting requests.', 60);
      return response.status >= 500
        ? unavailable()
        : failure('UNEXPECTED_STATUS', 'CNB rejected the request. Check the date.');
    }
    const text = await readLimitedText(response, 1024 * 1024, callSignal(), trackToolCleanup);
    checkToolCallDeadline();
    try {
      return await runWorker(new URL('../dist/worker.js', import.meta.url), {
        text,
        requestedDate,
        query,
      });
    } catch {
      return failure('INVALID_RESPONSE', 'CNB returned malformed or inconsistent rates.', 60);
    }
  });
}
export class CnbServer extends McpServer {
  async initialize() {}
  async listResources() {
    return [];
  }
  async readResource(): Promise<never> {
    throw new Error('No resources available.');
  }
  async listTools(): Promise<McpTool[]> {
    return tools.map((tool) => ({
      ...tool,
      annotations: { readOnlyHint: true, destructiveHint: false },
    }));
  }
  async callTool(name: string, args: unknown, context?: ToolCallContext) {
    try {
      return await withToolCallDeadline(
        20000,
        async () => {
          const result = await lookup(name, args);
          checkToolCallDeadline();
          return result;
        },
        context,
      );
    } catch (error) {
      if (error instanceof WorkerQueueFullError) return failure('SERVICE_BUSY', error.message, 60);
      if (context?.signal.aborted || callSignal()?.aborted)
        return failure('CANCELLED', 'The request was cancelled.');
      if (error instanceof DOMException && error.name === 'TimeoutError')
        return failure('TIMEOUT', 'The CNB request exceeded its deadline.', 60);
      if (error instanceof ResponseReadError) {
        if (error.code === 'TOO_LARGE')
          return failure('RESPONSE_TOO_LARGE', 'The CNB response exceeded 1 MiB.');
        return failure('READ_FAILED', 'Could not read the CNB response.', 60);
      }
      return unavailable();
    }
  }
}
