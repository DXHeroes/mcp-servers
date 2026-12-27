import { readFileSync } from 'node:fs';

const key = 'g'.repeat(64);
const paths = [`periods/${key}/2025-01-03/2025-01-04`, `by-id/${key}/2025/7`];
globalThis.fetch = async (input, init) => {
  if (
    !paths.some((path) => input === `https://fioapi.fio.cz/v1/rest/${path}/transactions.json`) ||
    init?.method !== 'GET' ||
    init.redirect !== 'error'
  )
    throw new Error('Unexpected request');
  if (process.env.FIO_FIXTURE === 'failure') {
    return new Response(
      new ReadableStream({
        pull() {
          throw new Error(`private-bank-data ${input}`);
        },
      }),
    );
  }
  return new Response(readFileSync(new URL('./statement.json.txt', import.meta.url)));
};
