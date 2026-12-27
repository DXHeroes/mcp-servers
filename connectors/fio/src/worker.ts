import { parentPort, workerData } from 'node:worker_threads';
import { parseExactJson } from '@dxheroes/mcp-provider-json';
import { callError, failure } from './errors.js';
import type { Query } from './query.js';
import { readStatement } from './statement.js';

const { text, q, token }: { text: string; q: Query; token: string } = workerData;
try {
  const structuredContent = readStatement(parseExactJson(text), q, token);
  const result = {
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
  parentPort?.postMessage(
    Buffer.byteLength(JSON.stringify(result)) > 128 * 1024
      ? failure('RESULT_TOO_LARGE', 'Reduce the page size or request a summary.')
      : result,
  );
} catch (error) {
  parentPort?.postMessage(callError(error, false));
}
