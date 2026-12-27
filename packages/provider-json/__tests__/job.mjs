import { parentPort, workerData } from 'node:worker_threads';

if (workerData === 'crash') throw new Error('private');
if (workerData === 'disconnect') process.exit(0);
if (workerData instanceof SharedArrayBuffer) {
  const gate = new Int32Array(workerData);
  Atomics.add(gate, 0, 1);
  Atomics.wait(gate, 1, 0);
}
parentPort.postMessage([Object.keys(process.env), process.execArgv]);
