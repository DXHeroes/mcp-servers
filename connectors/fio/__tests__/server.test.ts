import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mcpPackage } from '../src/index.js';

const period = 'fio_get_period';
const statement = 'fio_get_statement';
const dates = { from: '2026-03-29', to: '2026-03-30' };
const number = { year: 2026, id: 3 };
const token = 'a'.repeat(64);
const row = {
  column22: { value: 'BIG' },
  column0: { value: Date.parse('2026-03-29T22:30:00Z') },
  column1: { value: 'DEBIT' },
  column14: { value: 'CZK' },
  column4: { value: '0558' },
  column5: null,
  column6: { value: '000' },
  column16: { value: 'private message' },
  column17: { value: 12345 }, // Several transactions can share an order ID.
};
const withId = (value: string | number) => ({ ...row, column22: { value } });

function bank(rows: unknown[] = [row], info: Record<string, unknown> = {}) {
  return JSON.stringify({
    accountStatement: {
      info: {
        currency: 'CZK',
        dateStart: '2026-03-29+0100',
        dateEnd: '2026-03-30+0200',
        openingBalance: 0,
        closingBalance: 'DEBIT',
        yearList: null,
        idList: null,
        ...info,
      },
      transactionList: { transaction: rows },
    },
  })
    .replaceAll('"BIG"', '9007199254740993')
    .replaceAll('"DEBIT"', '-123456789012345.6700');
}
const send = vi.fn<typeof fetch>();
let clock = Date.UTC(2026, 1, 1);
beforeEach(() => {
  vi.useFakeTimers();
  // Keep each test's time window disjoint from earlier multi-page calls.
  clock += 86400000;
  vi.advanceTimersByTime(clock - Date.UTC(2026, 1, 1));
  vi.setSystemTime(clock);
  vi.stubGlobal(
    'fetch',
    send.mockReset().mockImplementation(async () => new Response(bank())),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function server(key: string | null = token) {
  const instance = mcpPackage.createServer(
    key === null ? null : { apiKey: key, headerName: 'Authorization', headerValue: '' },
  );
  await instance.initialize();
  return instance;
}
function payload(result: unknown) {
  const { content, structuredContent } = result as {
    content: [{ text: string }];
    structuredContent: Record<string, unknown>;
  };
  expect(JSON.parse(content[0].text)).toEqual(structuredContent);
  return structuredContent;
}
function checkRequest(path: string) {
  const [url, options] = send.mock.calls[0] ?? [];
  expect(String(url) === `https://fioapi.fio.cz/v1/rest/${path}/transactions.json`).toBe(true);
  expect(options).toMatchObject({
    method: 'GET',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
  expect(send.mock.calls.length).toBe(1);
}

it('counts slow bodies across tokens and checks existing cooldowns before capacity', async () => {
  const first = await server('A'.repeat(64));
  const others = await Promise.all(Array.from('BCDEFGHIJ', (key) => server(key.repeat(64))));
  const retry = await server('K'.repeat(64));
  const extra = await server('L'.repeat(64));
  const stop = new AbortController();
  const cancel = vi.fn();
  for (let i = 0; i < 10; i++)
    send.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
  const pending = [first, ...others].map((s) => s.callTool(period, dates, { signal: stop.signal }));
  try {
    await setImmediate();
    expect(send).toHaveBeenCalledTimes(10);
    expect(payload(await first.callTool(statement, number)).code).toBe('RATE_LIMITED');
    expect(payload(await retry.callTool(period, {})).code).toBe('INVALID_INPUT');
    for (const s of [retry, extra])
      expect(payload(await s.callTool(period, dates))).toMatchObject({
        code: 'SERVICE_BUSY',
        retryable: true,
        retryAfterSeconds: 30,
      });
    expect(send).toHaveBeenCalledTimes(10);
  } finally {
    stop.abort();
    await Promise.all(pending);
  }
  expect(cancel).toHaveBeenCalledTimes(10);
  expect(payload(await retry.callTool(period, dates)).totalCount).toBe(1);
});

it.each(['timeout', 'cancel'])('interrupts processing after EOF on %s', async (event) => {
  const controller = new AbortController();
  const response = new Response(bank());
  send.mockResolvedValueOnce(response);
  const pending = (await server()).callTool(period, dates, { signal: controller.signal });
  await setImmediate();
  expect(response.bodyUsed && !response.body?.locked).toBe(true);
  if (event === 'cancel') controller.abort();
  else vi.advanceTimersByTime(20000);
  expect(payload(await pending).code).toBe(event === 'cancel' ? 'CANCELLED' : 'TIMEOUT');
  expect(send).toHaveBeenCalledOnce();
});

it('keeps simultaneous account results separate', async () => {
  send.mockResolvedValueOnce(new Response(bank([], { closingBalance: '3.50' })));
  send.mockResolvedValueOnce(new Response(bank([], { closingBalance: '8.20' })));
  const a = await server();
  const b = await server('q'.repeat(64));
  const results = await Promise.all([a.callTool(period, dates), b.callTool(period, dates)]);
  expect(results.map((result) => payload(result).closingBalance)).toEqual(['3.50', '8.20']);
});

it.each([
  [
    'closing balance',
    bank().replace('"closingBalance":', '"closingBalance":9999.99,"closingBalance":'),
  ],
  ['transaction amount', bank().replace('"value":-', '"v\\u0061lue":null,"value":-')],
])('rejects duplicate %s fields', async (_label, raw) => {
  send.mockResolvedValueOnce(new Response(raw));
  const result = await (await server()).callTool(period, dates);
  expect(result).toMatchObject({ isError: true });
  const data = payload(result);
  expect(data).toMatchObject({ code: 'INVALID_RESPONSE', retryable: true, retryAfterSeconds: 30 });
  expect(data).not.toHaveProperty('closingBalance');
  expect(data).not.toHaveProperty('transactions');
  expect(JSON.stringify(result)).not.toContain('private');
  expect(JSON.stringify(result)).not.toContain(token);
  expect(send).toHaveBeenCalledOnce();
});

it.each([
  [period, dates, { limit: 1 }, row],
  [period, dates, { summaryOnly: true }, withId('09007199254740993')],
  [statement, number, { limit: 1 }, { ...withId('9007199254740993'), column1: { value: 0 } }],
  [statement, number, { summaryOnly: true }, row],
] as const)(
  'rejects repeated transaction IDs in %s with %j and %j',
  async (tool, selection, options, duplicate) => {
    const body = bank([withId(2), row, withId(3), duplicate], { yearList: 2026, idList: 3 });
    send.mockResolvedValueOnce(new Response(body));
    const result = await (await server()).callTool(tool, { ...selection, ...options });
    expect(result).toMatchObject({ isError: true });
    expect(payload(result)).toEqual({
      code: 'INVALID_RESPONSE',
      message: expect.any(String),
      retryable: true,
      retryAfterSeconds: 30,
    });
    const output = JSON.stringify(result);
    for (const hidden of ['9007199254740993', '-123456789012345.6700', 'private', token])
      expect(output).not.toContain(hidden);
    expect(send).toHaveBeenCalledOnce();
  },
);

it('preserves distinct transaction IDs beyond safe integer precision in bank order', async () => {
  send.mockResolvedValueOnce(new Response(bank([row, withId('09007199254740992')])));
  expect(payload(await (await server()).callTool(period, dates))).toMatchObject({
    totalCount: 2,
    transactions: [{ id: '9007199254740993' }, { id: '09007199254740992' }],
  });
});

it('rejects a large malformed transaction list', async () => {
  send.mockResolvedValueOnce(new Response(bank(Array(200000).fill(null))));
  expect(payload(await (await server()).callTool(period, dates)).code).toBe('INVALID_RESPONSE');
});
it('rejects a changed cursor position even when the statement is unchanged', async () => {
  const s = await server();
  const body = bank([1, 2, 3, 4].map(withId));
  send.mockImplementation(async () => new Response(body));
  const { nextCursor } = payload(await s.callTool(period, { ...dates, limit: 1 }));
  expect(String(nextCursor)).toMatch(/^1\./);
  vi.advanceTimersByTime(30000);
  const cursor = String(nextCursor).replace(/^1\./, '3.');
  expect(await s.callTool(period, { ...dates, limit: 1, cursor })).toMatchObject({
    isError: true,
    structuredContent: { code: 'STALE_CURSOR' },
  });
});
it('accepts compact offsets, converts instants to Prague days and rejects impossible dates', async () => {
  const s = await server();
  const interval = { from: '2025-01-03', to: '2025-01-04' };
  const read = (value: string) => {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(
      new Response(
        bank([{ ...row, column0: { value } }], { dateStart: interval.from, dateEnd: interval.to }),
      ),
    );
    return s.callTool(period, interval);
  };
  expect(payload(await read('2025-01-03T22:15:00+0100')).transactions).toMatchObject([
    { date: '2025-01-03' },
  ]);
  expect(payload(await read('2025-01-03T23:15:00+0000')).transactions).toMatchObject([
    { date: '2025-01-04' },
  ]);
  expect(await read('2024-12-34T22:15:00+0100')).toMatchObject({ isError: true });
});
it('does not reserve a slot for an already cancelled request', async () => {
  const s = await server();
  const result = await s.callTool(period, dates, { signal: AbortSignal.abort(new Error(token)) });
  expect(JSON.stringify(result).includes(token)).toBe(false);
  expect(result).toMatchObject({ isError: true, structuredContent: { code: 'CANCELLED' } });
  expect(send.mock.calls.length).toBe(0);
  expect(payload(await s.callTool(period, dates)).totalCount).toBe(1);
});
it('dispatches in the same turn and blocks a second tool 29500 ms after a delayed 503', async () => {
  const a = await server();
  const b = await server();
  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const first = a.callTool(period, dates);
  await Promise.resolve();
  const dispatched = send.mock.calls.length;
  vi.advanceTimersByTime(500);
  expect(payload(await first).code).toBe('UPSTREAM_UNAVAILABLE');
  vi.advanceTimersByTime(29500);
  expect(payload(await b.callTool(statement, number))).toMatchObject({
    code: 'RATE_LIMITED',
    retryAfterSeconds: 1,
  });
  expect(dispatched).toBe(1);
  expect(send.mock.calls.length).toBe(1);
});

it.each(['headers', 'failure', 'abort', 'timeout'])(
  'waits a full 30 seconds after delayed %s across instances and clock changes',
  async (event) => {
    const a = await server();
    const b = await server();
    const other = await server('c'.repeat(64));
    const controller = new AbortController();
    let respond!: (response: Response) => void;
    let fail!: (error: Error) => void;
    send.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve, reject) => {
          respond = resolve;
          fail = reject;
        }),
    );
    const pending = a.callTool(period, dates, { signal: controller.signal });
    await vi.advanceTimersByTimeAsync(5000);
    expect(payload(await b.callTool(statement, number))).toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 30,
    });
    expect(payload(await other.callTool(period, dates)).totalCount).toBe(1);
    expect(send.mock.calls.length).toBe(2);
    if (event === 'headers') respond(new Response(bank()));
    else if (event === 'failure') fail(new Error(token));
    else if (event === 'abort') controller.abort();
    else await vi.advanceTimersByTimeAsync(15000);
    const result = payload(await pending);
    if (event === 'headers') expect(result.totalCount).toBe(1);
    else
      expect(result.code).toBe(
        event === 'abort' ? 'CANCELLED' : event === 'timeout' ? 'TIMEOUT' : 'INVALID_RESPONSE',
      );
    vi.setSystemTime(clock + 86400000);
    vi.advanceTimersByTime(1000);
    // A late rejection must not restart the cooldown after cancellation.
    if (event === 'abort') fail(new Error(token));
    await vi.advanceTimersByTimeAsync(28999);
    expect(payload(await b.callTool(statement, number))).toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 1,
    });
    expect(send.mock.calls.length).toBe(2);
    vi.setSystemTime(clock - 86400000);
    vi.advanceTimersByTime(1);
    send.mockResolvedValueOnce(new Response(bank([], { yearList: 2026, idList: 3 })));
    expect(payload(await b.callTool(statement, number)).totalCount).toBe(0);
    expect(send.mock.calls.length).toBe(3);
  },
);

it.each(['abort', 'timeout'])(
  'checks for %s during validation before reserving a token',
  async (event) => {
    const a = await server();
    const b = await server();
    const controller = new AbortController();
    const args = {
      ...number,
      get id() {
        if (event === 'abort') controller.abort();
        else vi.advanceTimersByTime(20000);
        return number.id;
      },
    };
    const result = await a.callTool(statement, args, { signal: controller.signal });
    expect(payload(result).code).toBe(event === 'abort' ? 'CANCELLED' : 'TIMEOUT');
    expect(send.mock.calls.length).toBe(0);
    expect(payload(await b.callTool(period, dates)).totalCount).toBe(1);
  },
);

it('paces both tools and instances per token, including a failed send', async () => {
  const a = await server(),
    b = await server(),
    other = await server('b'.repeat(64));
  send.mockRejectedValueOnce(new Error(`private ${token}`));
  const [failed, blocked, ok] = await Promise.all([
    a.callTool(period, dates),
    b.callTool(statement, number),
    other.callTool(period, dates),
  ]);
  expect(JSON.stringify(failed).includes(token)).toBe(false);
  expect(failed).toMatchObject({ isError: true });
  expect(blocked).toMatchObject({ isError: true, structuredContent: { retryAfterSeconds: 30 } });
  expect(payload(ok).totalCount).toBe(1);
  vi.advanceTimersByTime(29999);
  expect(await a.callTool(period, dates)).toMatchObject({
    structuredContent: { retryAfterSeconds: 1 },
  });
  expect(send.mock.calls.length).toBe(2);
  vi.advanceTimersByTime(1);
  expect(payload(await b.callTool(period, dates)).totalCount).toBe(1);
  expect(send.mock.calls.length).toBe(3);
});
it.each([
  [401, 'ACCESS_DENIED'],
  [403, 'ACCESS_DENIED'],
  [409, 'RATE_LIMITED'],
  [429, 'RATE_LIMITED'],
  [413, 'PERIOD_TOO_LARGE'],
  [422, 'STRONG_AUTH_REQUIRED'],
  [503, 'UPSTREAM_UNAVAILABLE'],
  [302, 'UNEXPECTED_STATUS'],
] as const)('handles HTTP %i without reading the error body or retrying', async (status, code) => {
  const cancel = vi.fn();
  const body = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(`private ${token}`));
    },
    cancel,
  });
  send.mockResolvedValueOnce(
    new Response(body, { status, headers: { location: `https://example.invalid/${token}` } }),
  );
  const result = await (await server()).callTool(period, dates);
  expect(JSON.stringify(result)).not.toMatch(/private|example\.invalid|a{64}/);
  expect(result).toMatchObject({ isError: true, structuredContent: { code } });
  expect(cancel).toHaveBeenCalledOnce();
  expect(send.mock.calls.length).toBe(1);
});
it('does not expose errors raised while reading the body', async () => {
  const logs = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
  send.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        pull() {
          throw new Error(`https://fioapi.fio.cz/private/${token}`);
        },
      }),
    ),
  );
  const result = await (await server()).callTool(period, dates);
  expect(result).toMatchObject({ isError: true, structuredContent: { code: 'READ_FAILED' } });
  expect(JSON.stringify(result)).not.toMatch(/private|fioapi|a{64}/);
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});
it.each([true, false])('interrupts a stalled response (client abort: %s)', async (clientAbort) => {
  const cancel = vi.fn();
  const controller = new AbortController();
  send.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
  const pending = (await server()).callTool(period, dates, { signal: controller.signal });
  await vi.advanceTimersByTimeAsync(1);
  if (clientAbort) controller.abort(new Error(token));
  else await vi.advanceTimersByTimeAsync(19999);
  const result = await pending;
  expect(JSON.stringify(result).includes(token)).toBe(false);
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { code: clientAbort ? 'CANCELLED' : 'TIMEOUT' },
  });
  expect(cancel).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(clientAbort ? 29999 : 10000);
  expect(payload(await (await server()).callTool(period, dates)).totalCount).toBe(1);
});
it('lists only two read tools and reads exact values without other bank fields', async () => {
  const s = await server();
  const tools = await s.listTools();
  expect(tools.map((t) => t.name)).toEqual([period, statement]);
  for (const tool of tools)
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  const data = payload(await s.callTool(period, dates));
  checkRequest(`periods/${token}/2026-03-29/2026-03-30`);
  expect(data).toEqual({
    ...dates,
    currency: 'CZK',
    openingBalance: '0',
    closingBalance: '-123456789012345.6700',
    totalCount: 1,
    hasMore: false,
    transactions: [
      {
        id: '9007199254740993',
        date: '2026-03-30',
        amount: '-123456789012345.6700',
        currency: 'CZK',
        constantSymbol: '0558',
        specificSymbol: '000',
      },
    ],
  });
});
it('reads an empty numbered statement', async () => {
  send.mockResolvedValueOnce(new Response(bank([], { yearList: 2026, idList: 3 })));
  const result = payload(await (await server()).callTool(statement, number));
  checkRequest(`by-id/${token}/2026/3`);
  expect(result).toMatchObject({
    ...dates,
    year: '2026',
    id: '3',
    totalCount: 0,
    transactions: [],
  });
});
it('rejects invalid calls before allocating a slot', async () => {
  const s = await server();
  for (const args of [
    { ...dates, extra: 1 },
    { ...dates, from: '2026-02-29' },
    { ...dates, to: '2026-01-01' },
    { ...dates, summaryOnly: true, limit: 1 },
    { ...dates, limit: 101 },
    { ...dates, limit: 0 },
    { ...dates, cursor: 'bad' },
  ])
    expect(await s.callTool(period, args)).toMatchObject({ isError: true });
  for (const args of [
    { year: 999, id: 3 },
    { year: '2026', id: 3 },
    { year: 2026, id: 0 },
    { year: 2026, id: 1.5 },
    { ...number, token },
  ])
    expect(await s.callTool(statement, args)).toMatchObject({ isError: true });
  expect(await s.callTool('last', {})).toMatchObject({ isError: true });
  for (const key of [
    null,
    '',
    'a'.repeat(63),
    ...['/', '?', '#', ' ', '\n', '%', '\\'].map((c) => token.slice(1) + c),
  ])
    expect(await (await server(key)).callTool(period, dates)).toMatchObject({ isError: true });
  expect(send.mock.calls.length).toBe(0);
  expect(payload(await s.callTool(period, dates)).totalCount).toBe(1);
});

it.each([
  [period, dates],
  [statement, number],
] as const)('restarts %s after a stale cursor in bank order', async (tool, selection) => {
  const s = await server();
  const args = { ...selection, limit: 100 };
  const rows = Array.from({ length: 101 }, (_, i) => withId(i + 1));
  const info = { yearList: 2026, idList: 3 };
  send.mockResolvedValueOnce(new Response(bank(rows, info)));
  const { nextCursor } = payload(await s.callTool(tool, args));
  const changed = bank(rows.reverse(), info);
  send.mockImplementation(async () => new Response(changed));
  vi.advanceTimersByTime(30000);
  const stale = payload(await s.callTool(tool, { ...args, cursor: nextCursor }));
  expect(stale).toMatchObject({
    code: 'STALE_CURSOR',
    retryable: false,
    retryAfterSeconds: 30,
    message: expect.stringMatching(/discard .*pages.*30 seconds.*without a cursor/i),
  });
  vi.advanceTimersByTime(29999);
  expect(payload(await s.callTool(tool, args))).toMatchObject({
    code: 'RATE_LIMITED',
    retryable: true,
    retryAfterSeconds: 1,
  });
  expect(send).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  const first = payload(await s.callTool(tool, args));
  expect(first).toMatchObject({
    hasMore: true,
    transactions: Array.from({ length: 100 }, (_, i) => ({ id: String(101 - i) })),
  });
  vi.advanceTimersByTime(30000);
  const last = payload(await s.callTool(tool, { ...args, cursor: first.nextCursor }));
  expect(last).toMatchObject({ hasMore: false, transactions: [{ id: '1' }] });
  expect(last).not.toHaveProperty('nextCursor');
});

it('resumes in bank order and detects content, order and selection changes', async () => {
  const s = await server();
  const second = { ...row, column22: { value: 2 }, column1: { value: 0 } };
  async function page(rows: unknown[], cursor?: unknown) {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(new Response(bank(rows)));
    return s.callTool(period, { ...dates, limit: 1, cursor });
  }
  const first = payload(await page([row, second]));
  expect(first).toMatchObject({
    totalCount: 2,
    hasMore: true,
    nextCursor: expect.any(String),
    transactions: [{ id: '9007199254740993' }],
  });
  const cursor = first.nextCursor;
  expect(payload(await page([row, second], cursor))).toMatchObject({
    hasMore: false,
    transactions: [{ id: '2', amount: '0' }],
  });
  for (const rows of [
    [second, row],
    [row, { ...second, column1: { value: 4 } }],
  ])
    expect(await page(rows, cursor)).toMatchObject({
      isError: true,
      structuredContent: { code: 'STALE_CURSOR' },
    });
  vi.advanceTimersByTime(30000);
  send.mockResolvedValueOnce(new Response(bank([row, second], { yearList: 2026, idList: 3 })));
  expect(await s.callTool(statement, { ...number, cursor })).toMatchObject({ isError: true });
});
it('omits empty statement numbers but never drops a reflected token in a partial pair', async () => {
  const key = '8'.repeat(64);
  const s = await server(key);
  send.mockResolvedValueOnce(new Response(bank([], { yearList: '', idList: '' })));
  expect(payload(await s.callTool(period, dates))).toEqual({
    ...dates,
    currency: 'CZK',
    openingBalance: '0',
    closingBalance: '-123456789012345.6700',
    totalCount: 0,
    transactions: [],
    hasMore: false,
  });
  vi.advanceTimersByTime(30000);
  send.mockResolvedValueOnce(new Response(bank([], { idList: key })));
  const result = await s.callTool(period, { ...dates, summaryOnly: true });
  expect(JSON.stringify(result).includes(key)).toBe(false);
  expect(result).toMatchObject({ isError: true });
});

it('rejects paging with summaryOnly in both original Zod schemas', async () => {
  for (const tool of await (await server()).listTools()) {
    const schema = tool.inputSchema;
    if (!('safeParse' in schema) || typeof schema.safeParse !== 'function')
      throw new Error('Expected a Zod schema');
    const selection = tool.name === period ? dates : number;
    expect(schema.safeParse({ ...selection, summaryOnly: true, limit: 10 }).success).toBe(false);
    const cursor = `1.${'a'.repeat(64)}`;
    expect(schema.safeParse({ ...selection, cursor }).success).toBe(true);
    expect(schema.safeParse({ ...selection, summaryOnly: true, cursor }).success).toBe(false);
  }
});

it('defaults to 50 and omits paging fields for summaries', async () => {
  const s = await server();
  send.mockResolvedValueOnce(
    new Response(bank(Array.from({ length: 51 }, (_, i) => withId(i + 1)))),
  );
  expect(payload(await s.callTool(period, dates)).transactions).toHaveLength(50);
  vi.advanceTimersByTime(30000);
  expect(payload(await s.callTool(period, { ...dates, summaryOnly: true }))).toEqual({
    ...dates,
    currency: 'CZK',
    openingBalance: '0',
    closingBalance: '-123456789012345.6700',
    totalCount: 1,
  });
});
it.each([
  [period, dates],
  [statement, number],
] as const)('explains how to reduce an oversized bank response for %s', async (tool, selection) => {
  const s = await server();
  for (const response of [
    new Response(null, { status: 413 }),
    new Response(' '.repeat(16 * 1024 * 1024 + 1)),
  ]) {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(response);
    const error = payload(await s.callTool(tool, { ...selection, limit: 1 }));
    expect(error).toMatchObject({ code: 'PERIOD_TOO_LARGE', retryable: false });
    expect(error.message).toMatch(/fio_get_period.*shorter date ranges/i);
    expect(error.message).toMatch(/limit.*only.*MCP result/i);
  }
});
it('bounds the decompressed body at 16 MiB, including without Content-Length', async () => {
  const s = await server();
  for (const extra of [0, 1]) {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(new Response(bank().padEnd(16 * 1024 * 1024 + extra)));
    const result = await s.callTool(period, dates);
    if (extra === 0) expect(payload(result).totalCount).toBe(1);
    else
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { code: 'PERIOD_TOO_LARGE' },
      });
  }
});
it('limits the entire serialized result, counting both representations', async () => {
  const s = await server();
  async function resultFor(length: number) {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(
      new Response(bank([{ ...row, column22: { value: '1'.repeat(length) } }])),
    );
    return s.callTool(period, dates);
  }
  const baseline = Buffer.byteLength(JSON.stringify(await resultFor(1)));
  const max = 1 + Math.floor((128 * 1024 - baseline) / 2);
  const full = await resultFor(max);
  expect(payload(full).totalCount).toBe(1);
  expect(Buffer.byteLength(JSON.stringify(full))).toBeGreaterThanOrEqual(128 * 1024 - 1);
  const oversized = await resultFor(max + 1);
  expect(Buffer.byteLength(JSON.stringify(oversized)) <= 128 * 1024).toBe(true);
  expect(oversized).toMatchObject({
    isError: true,
    structuredContent: { code: 'RESULT_TOO_LARGE' },
  });
});
it('rejects broken required fields and accepts timestamps with offsets', async () => {
  const s = await server();
  for (const body of [
    '{}',
    '{"accountStatement":{}}',
    bank([], { openingBalance: null }),
    bank([], { closingBalance: 'NaN' }),
    bank([{ ...row, column0: { value: '1' } }]),
    bank([{ ...row, column22: { value: '' } }]),
  ]) {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(new Response(body));
    expect(await s.callTool(period, dates)).toMatchObject({ isError: true });
  }
  vi.advanceTimersByTime(30000);
  send.mockResolvedValueOnce(
    new Response(bank([{ ...row, column0: { value: '2026-03-29T22:30:00+00:00' } }])),
  );
  expect(payload(await s.callTool(period, dates)).transactions).toMatchObject([
    { date: '2026-03-30' },
  ]);
});
it('rejects mismatched periods and statement IDs, including absent identification', async () => {
  const s = await server();
  for (const info of [
    { dateStart: '2026-03-28' },
    { dateEnd: '2026-03-31' },
    {},
    { yearList: 2025, idList: 3 },
    { yearList: 2026, idList: 4 },
  ]) {
    vi.advanceTimersByTime(30000);
    send.mockResolvedValueOnce(new Response(bank([], info)));
    const range = 'dateStart' in info || 'dateEnd' in info;
    expect(await s.callTool(range ? period : statement, range ? dates : number)).toMatchObject({
      isError: true,
    });
  }
});
it('validates every movement even beyond the page or in a summary', async () => {
  const key = '7'.repeat(64);
  const s = await server(key);
  for (const options of [{ limit: 1 }, { summaryOnly: true }]) {
    for (const invalid of [
      { column1: {} },
      { column22: null },
      { column0: { value: '2026-02-29+0100' } },
      { column14: { value: 'CZ' } },
      { column5: { value: key } },
      { column1: { value: `1${key}` } },
    ]) {
      vi.advanceTimersByTime(30000);
      send.mockResolvedValueOnce(new Response(bank([row, { ...withId(2), ...invalid }])));
      const result = await s.callTool(period, { ...dates, ...options });
      expect(JSON.stringify(result).includes(key)).toBe(false);
      expect(result).toMatchObject({ isError: true });
    }
  }
});
