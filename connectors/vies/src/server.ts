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
import { z } from 'zod';
import { failure } from './response.js';

const name = 'vies_check_vat';
const countries = new Set(
  'AT BE BG CY CZ DE DK EE EL ES FI FR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI'.split(' '),
);
const inputSchema = z.strictObject({
  countryCode: z
    .string()
    .trim()
    .regex(/^\s*[A-Za-z]{2}\s*$/)
    .toUpperCase()
    .refine((code) => countries.has(code)),
  vatNumber: z
    .string()
    .trim()
    .regex(/^\s*[A-Za-z0-9]{1,12}\s*$/)
    .toUpperCase(),
});

function unavailable() {
  return failure('UPSTREAM_UNAVAILABLE', 'Could not reach VIES. Try again later.', true);
}
async function lookup(tool: string, args: unknown) {
  if (tool !== name) return failure('UNKNOWN_TOOL', 'Choose vies_check_vat.');
  const query = inputSchema.safeParse(args).data;
  if (!query)
    return failure(
      'INVALID_INPUT',
      'Supply only a supported VIES country code and a VAT number of 1–12 ASCII letters or digits.',
    );
  return withWorkerSlot(callSignal(), async (runWorker) => {
    checkToolCallDeadline();
    const response = await fetch(
      'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: callSignal(),
        body: JSON.stringify(query),
      },
    );
    if (response.status !== 200) {
      trackToolCleanup(response.body?.cancel());
      if (response.status === 429)
        return failure('RATE_LIMITED', 'VIES is limiting requests.', true);
      if (response.status === 408 || response.status >= 500) return unavailable();
      return failure(
        'UNEXPECTED_STATUS',
        'VIES rejected the request. Check the input and access restrictions.',
      );
    }
    const text = await readLimitedText(response, 1024 * 1024, callSignal(), trackToolCleanup);
    checkToolCallDeadline();
    try {
      return await runWorker(new URL('../dist/worker.js', import.meta.url), { text, query });
    } catch {
      return failure('INVALID_RESPONSE', 'VIES returned incomplete or inconsistent data.');
    }
  });
}

export class ViesServer extends McpServer {
  async initialize() {}
  async listResources() {
    return [];
  }
  async readResource(): Promise<never> {
    throw new Error('No resources available.');
  }
  async listTools(): Promise<McpTool[]> {
    return [
      {
        name,
        inputSchema,
        description:
          'Check one VAT number in VIES. Supply the country code separately (EL for Greece, XI for Northern Ireland). Keep leading zeros.',
        annotations: { readOnlyHint: true, destructiveHint: false },
      },
    ];
  }
  async callTool(tool: string, args: unknown, context?: ToolCallContext) {
    try {
      return await withToolCallDeadline(
        20000,
        async () => {
          const result = await lookup(tool, args);
          checkToolCallDeadline();
          return result;
        },
        context,
      );
    } catch (error) {
      if (error instanceof WorkerQueueFullError)
        return failure('SERVICE_BUSY', error.message, true);
      if (context?.signal.aborted || callSignal()?.aborted)
        return failure('CANCELLED', 'The request was cancelled.');
      if (error instanceof DOMException && error.name === 'TimeoutError')
        return failure('TIMEOUT', 'The VIES check exceeded its deadline.', true);
      if (error instanceof ResponseReadError) {
        if (error.code === 'TOO_LARGE')
          return failure('RESPONSE_TOO_LARGE', 'The VIES response exceeded 1 MiB.');
        if (error.code === 'INVALID_UTF8')
          return failure('INVALID_RESPONSE', 'VIES returned invalid UTF-8.');
        return failure('READ_FAILED', 'Could not read the VIES response.', true);
      }
      return unavailable();
    }
  }
}
