import { parentPort, workerData } from 'node:worker_threads';
import { limitResult, type Query, readRates } from './rates.js';

const { text, requestedDate, query }: { text: string; requestedDate: string; query: Query } =
  workerData;
try {
  parentPort?.postMessage(limitResult(readRates(text, requestedDate, query)));
} catch {
  // Exiting without a result maps to INVALID_RESPONSE in the caller.
  parentPort?.close();
}
