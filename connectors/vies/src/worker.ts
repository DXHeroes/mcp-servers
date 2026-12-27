import { parentPort, workerData } from 'node:worker_threads';
import { failure, readDecision } from './response.js';

const { text, query }: { text: string; query: Parameters<typeof readDecision>[1] } = workerData;
try {
  const result = readDecision(text, query);
  parentPort?.postMessage(
    Buffer.byteLength(JSON.stringify(result)) > 128 * 1024
      ? failure('RESULT_TOO_LARGE', 'The VIES result exceeded 128 KiB.')
      : result,
  );
} catch {
  // Exiting without a result maps to INVALID_RESPONSE in the caller.
  parentPort?.close();
}
