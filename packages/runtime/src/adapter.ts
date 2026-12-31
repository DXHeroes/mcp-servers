import {
  type McpPackage,
  type McpServer,
  normalizeToolInputSchemas,
  normalizeToolResult,
  type ToolCallContext,
  withToolCallContext,
} from '@dxheroes/mcp-kit';
import type {
  CallToolResult,
  GetPromptResult,
  ListToolsResult,
  ReadResourceResult,
} from '@modelcontextprotocol/server';
import { Server } from '@modelcontextprotocol/server';
import { type RequestDeadline, requestBudget } from './lifecycle.js';

export function createAdapter(
  pkg: McpPackage,
  connector: McpServer,
  limits = { totalTimeoutMs: 3600000, idleTimeoutMs: 300000 },
  deadline?: RequestDeadline,
): Server & { drainOperations: () => Promise<void> } {
  const server = new Server(
    { name: pkg.metadata.id, version: pkg.metadata.version },
    { capabilities: { tools: {}, resources: {}, prompts: {} } },
  );
  const operations = new Set<Promise<unknown>>();
  async function track<T>(run: () => Promise<T>): Promise<T> {
    const operation = run();
    operations.add(operation);
    try {
      return await operation;
    } finally {
      operations.delete(operation);
    }
  }
  async function bounded<T>(
    signal: AbortSignal,
    run: (call: ToolCallContext, check: () => void) => Promise<T>,
    notify?: () => Promise<void>,
  ): Promise<T> {
    const budget = requestBudget(signal, deadline ?? limits.totalTimeoutMs, limits.idleTimeoutMs);
    const call: ToolCallContext = { signal: budget.signal, trackWork: track };
    if (notify) {
      call.onProgress = async () => {
        if (!budget.progress()) return;
        try {
          await notify();
        } catch {
          budget.progressFailed();
        }
      };
    }
    try {
      return await budget.run(() =>
        track(() => withToolCallContext(call, () => run(call, budget.check))),
      );
    } finally {
      budget.dispose();
    }
  }
  server.setRequestHandler('tools/list', async (_req, context) =>
    bounded(
      context.mcpReq.signal,
      async () =>
        ({ tools: normalizeToolInputSchemas(await connector.listTools()) }) as ListToolsResult,
    ),
  );
  server.setRequestHandler('tools/call', async (request, context) => {
    let progress = 0;
    return bounded(
      context.mcpReq.signal,
      async (call, check) => {
        const result = await connector.callTool(
          request.params.name,
          request.params.arguments ?? {},
          call,
        );
        check();
        const tool = (await connector.listTools()).find((t) => t.name === request.params.name);
        check();
        return server.projectCallToolResult(
          normalizeToolResult(result).result as CallToolResult,
          tool?.outputSchema,
        );
      },
      async () => {
        const token = request.params._meta?.progressToken;
        if (token !== undefined)
          await context.mcpReq.notify({
            method: 'notifications/progress',
            params: { progressToken: token, progress: ++progress },
          });
      },
    );
  });
  server.setRequestHandler('resources/list', async (_req, context) =>
    bounded(context.mcpReq.signal, async () => ({ resources: await connector.listResources() })),
  );
  server.setRequestHandler('resources/read', async (req, context) =>
    bounded(
      context.mcpReq.signal,
      async () => (await connector.readResource(req.params.uri)) as ReadResourceResult,
    ),
  );
  server.setRequestHandler('prompts/list', async (_req, context) =>
    bounded(context.mcpReq.signal, async () => ({ prompts: await connector.listPrompts() })),
  );
  server.setRequestHandler('prompts/get', async (req, context) =>
    bounded(
      context.mcpReq.signal,
      async () =>
        (await connector.getPrompt(req.params.name, req.params.arguments)) as GetPromptResult,
    ),
  );
  return Object.assign(server, {
    drainOperations: async () => {
      // An active handler can start more work after the first snapshot.
      while (operations.size) await Promise.allSettled(operations);
    },
  });
}
