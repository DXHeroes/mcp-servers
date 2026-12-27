import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mcpPackage } from '../src/index.js';
import { limitResult } from '../src/server.js';

const get = 'cnb_get_rates';
const convert = 'cnb_convert_to_czk';
const date = '2025-01-05';
const validFor = '2025-01-03';
const eur = { validFor, currencyCode: 'EUR', amount: 1, rate: 25.155 };
const php = { validFor, currencyCode: 'PHP', amount: 100, rate: 42.045 };
const idr = { validFor, currencyCode: 'IDR', amount: 1000, rate: 1.509 };
const body = JSON.stringify({ rates: [eur, php, idr] });
const send = vi.fn<typeof fetch>();
const server = mcpPackage.createServer(null);
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    send.mockReset().mockImplementation(async () => new Response(body)),
  );
  await server.initialize();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await server.close();
});

it.each(['"rate":0,"rate":25.160', '"rate":25.160,"\\u0072ate":4.05'])(
  'rejects duplicate quotes in %s',
  async (fields) => {
    const raw = body.replace('"rate":25.155', `"note":"private",${fields}`);
    send.mockResolvedValueOnce(new Response(raw));
    const result = await server.callTool(convert, { date, currency: 'EUR', amount: '2' });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { code: 'INVALID_RESPONSE', retryable: true, retryAfterSeconds: 60 },
    });
    expect(result).not.toHaveProperty('structuredContent.amountCzk');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(send).toHaveBeenCalledOnce();
  },
);

it('honours the deadline after EOF', async () => {
  const response = new Response(body);
  send.mockResolvedValueOnce(response);
  const pending = server.callTool(convert, { date, currency: 'PHP', amount: '200' });
  await setImmediate();
  expect(response.bodyUsed && !response.body?.locked).toBe(true);
  vi.advanceTimersByTime(20000);
  await expect(pending).resolves.toMatchObject({ structuredContent: { code: 'TIMEOUT' } });
  expect(send).toHaveBeenCalledOnce();
});

it.each([
  ['2025-01-01', '2024-12-31', 25.185, '25.185'],
  ['2025-01-03', '2025-01-03', 25.155, '25.155'],
  ['2025-01-04', '2025-01-03', 25.155, '25.155'],
  ['2025-01-05', '2025-01-03', 25.155, '25.155'],
  ['2025-01-06', '2025-01-06', 25.16, '25.16'],
])('reads the published date for %s', async (requestedDate, published, rate, expected) => {
  send.mockResolvedValueOnce(
    Response.json({ rates: [{ ...eur, validFor: published, rate, country: 'EMU' }] }),
  );
  expect(await server.callTool(get, { date: requestedDate, currency: 'eUr' })).toMatchObject({
    structuredContent: {
      requestedDate,
      validFor: published,
      rates: [{ currencyCode: 'EUR', amount: 1, rate: expected }],
    },
  });
  expect(send).toHaveBeenCalledExactlyOnceWith(
    `https://api.cnb.cz/cnbapi/exrates/daily?date=${requestedDate}&lang=EN`,
    { method: 'GET', redirect: 'error', signal: expect.any(AbortSignal) },
  );
});
it.each([
  ['2025-06-30T21:59:59Z', '2025-06-30'],
  ['2025-06-30T22:00:00Z', '2025-07-01'],
  ['2025-01-04T23:00:00Z', date],
])('defaults to Prague at %s', async (now, requestedDate) => {
  vi.setSystemTime(new Date(now));
  expect(await server.callTool(get, {})).toMatchObject({
    structuredContent: {
      requestedDate,
      validFor,
      rates: [
        { currencyCode: 'EUR', amount: 1, rate: '25.155' },
        { currencyCode: 'PHP', amount: 100, rate: '42.045' },
        { currencyCode: 'IDR', amount: 1000, rate: '1.509' },
      ],
    },
  });
});
it.each([
  ['eur', '-1', '25.155', 1, '-25.16'],
  ['PHP', '200.00', '42.045', 100, '84.09'],
  ['idr', '10000', '1.509', 1000, '15.09'],
])('reports the exact %s quote used', async (currency, amount, rate, rateAmount, amountCzk) => {
  const structuredContent = {
    requestedDate: date,
    validFor,
    currency: currency.toUpperCase(),
    amount,
    rate,
    rateAmount,
    amountCzk,
  };
  expect(await server.callTool(convert, { date, currency, amount })).toEqual({
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  });
});
it('preserves the original decimal tokens through the final rounding', async () => {
  send.mockResolvedValueOnce(new Response(body.replace('25.155', '1.004999999999999999')));
  expect(await server.callTool(convert, { date, currency: 'EUR', amount: '1' })).toMatchObject({
    structuredContent: { validFor, rate: '1.004999999999999999', amountCzk: '1.00' },
  });
});
it('rejects invalid input without dispatch', async () => {
  for (const args of [
    null,
    [],
    { date: '2025-02-29' },
    { date: '2025-2-01' },
    { currency: '€UR' },
    { currency: 123 },
    { amount: '1' },
    { url: 'x' },
  ]) {
    expect(await server.callTool(get, args)).toMatchObject({
      isError: true,
      structuredContent: { code: 'INVALID_INPUT', retryable: false },
    });
  }
  for (const args of [
    { amount: '1' },
    { currency: 'EUR', amount: '1', extra: true },
    ...[
      undefined,
      1,
      '+1',
      '-',
      '1.',
      '.3',
      '1,0',
      '1e3',
      ' 1',
      '1\n',
      '1'.repeat(25),
      '0.1234567890123',
    ].map((amount) => ({ currency: 'EUR', amount })),
  ]) {
    expect(await server.callTool(convert, args)).toMatchObject({
      isError: true,
      structuredContent: { code: 'INVALID_INPUT' },
    });
  }
  expect(await server.callTool('other', {})).toMatchObject({ isError: true });
  expect(send).not.toHaveBeenCalled();
});
it.each([
  { amount: 0 },
  { amount: -1 },
  { amount: 1.5 },
  { amount: '100' },
  { amount: null },
  { amount: 1e16 },
  { rate: -1 },
  { rate: 0 },
  { rate: '42.045' },
  { rate: true },
  { rate: null },
  { rate: undefined },
  { validFor: '2025-01-02' },
  { validFor: '2025-02-30' },
  { currencyCode: 'EUR' },
  { currencyCode: 'PH' },
  { currencyCode: 'php' },
])('checks even the unrequested row %j', async (change) => {
  send.mockResolvedValueOnce(Response.json({ rates: [eur, { ...php, ...change }] }));
  expect(await server.callTool(convert, { date, currency: 'EUR', amount: '1' })).toMatchObject({
    isError: true,
    structuredContent: { code: 'INVALID_RESPONSE' },
  });
});
it.each([
  '{',
  '{}',
  'null',
  body.replaceAll(validFor, '2025-01-06'),
  body.replace('25.155', '1e900'),
  body.replace('25.155', '1'.repeat(10000)),
  body.replace('25.155', `0.${'1'.repeat(10000)}`),
])('refuses malformed, future or excessive quotes (#$#)', async (text) => {
  send.mockResolvedValueOnce(new Response(text));
  expect(await server.callTool(get, { date })).toMatchObject({
    isError: true,
    structuredContent: { code: 'INVALID_RESPONSE' },
  });
});
it('distinguishes no published rates from an unlisted currency', async () => {
  send.mockResolvedValueOnce(Response.json({ rates: [] }));
  expect(await server.callTool(get, { date })).toMatchObject({
    isError: true,
    structuredContent: { code: 'NO_RATES' },
  });
  expect(await server.callTool(get, { date, currency: 'XXX' })).toMatchObject({
    isError: true,
    structuredContent: { code: 'UNKNOWN_CURRENCY' },
  });
});

it('keeps error text and structured data identical even without retry advice', async () => {
  const result = (await server.callTool(get, { date, currency: 'XXX' })) as {
    content: [{ text: string }];
    structuredContent: unknown;
  };
  expect(result.structuredContent).toStrictEqual(JSON.parse(result.content[0].text));
});

it.each([302, 400, 429, 503])('stops after HTTP %i and discards the body', async (status) => {
  const cancel = vi.fn();
  send.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status }));
  expect(await server.callTool(get, { date })).toMatchObject({
    isError: true,
    structuredContent: { retryable: status === 429 || status >= 500 },
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledOnce();
});
it('keeps network and stream diagnostics private', async () => {
  send.mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(c) {
          c.error(new Error('private'));
        },
      }),
    ),
  );
  for (const code of ['UPSTREAM_UNAVAILABLE', 'READ_FAILED']) {
    const result = await server.callTool(get, { date });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { code, retryable: true, retryAfterSeconds: 60 },
    });
    expect(JSON.stringify(result)).not.toContain('private');
  }
  expect(send).toHaveBeenCalledTimes(2);
});
it('does not dispatch cancelled requests', async () => {
  expect(await server.callTool(get, { date }, { signal: AbortSignal.abort() })).toMatchObject({
    isError: true,
    structuredContent: { code: 'CANCELLED' },
  });
  expect(send).not.toHaveBeenCalled();
});
it.each(['timeout', 'cancel'])(
  'interrupts a stalled body on %s including time spent waiting for headers',
  async (event) => {
    const cancel = vi.fn();
    const controller = new AbortController();
    send.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 7000));
      return new Response(new ReadableStream({ cancel }));
    });
    const pending = server.callTool(get, { date }, { signal: controller.signal });
    await vi.advanceTimersByTimeAsync(19999);
    expect(cancel).not.toHaveBeenCalled();
    if (event === 'cancel') controller.abort(new Error('private'));
    else await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({
      isError: true,
      structuredContent: { code: event === 'cancel' ? 'CANCELLED' : 'TIMEOUT' },
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  },
);
it('times out even when no response headers arrive', async () => {
  send.mockImplementationOnce(() => new Promise(() => {}));
  const pending = server.callTool(get, { date });
  await vi.advanceTimersByTimeAsync(20000);
  expect(await pending).toMatchObject({
    isError: true,
    structuredContent: { code: 'TIMEOUT', retryable: true },
  });
});
it('accepts 1 MiB and rejects one extra byte without Content-Length', async () => {
  const full = body.padEnd(1024 * 1024);
  send.mockResolvedValueOnce(new Response(full)).mockResolvedValueOnce(new Response(`${full} `));
  expect(await server.callTool(get, { date })).toMatchObject({ structuredContent: { validFor } });
  expect(await server.callTool(get, { date })).toMatchObject({
    isError: true,
    structuredContent: { code: 'RESPONSE_TOO_LARGE' },
  });
});
it('limits the combined text and structured result to 128 KiB', async () => {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const rates = Array.from({ length: 1308 }, (_, i) => ({
    validFor,
    amount: 1,
    rate: i < 37 ? 10 : 1,
    currencyCode: [676, 26, 1].map((n) => letters[Math.floor(i / n) % 26]).join(''),
  }));
  send.mockResolvedValueOnce(Response.json({ rates }));
  const result = await server.callTool(get, { date });
  expect(Buffer.byteLength(JSON.stringify(result))).toBe(128 * 1024);
  const extra = { text: '' };
  extra.text = 'x'.repeat(128 * 1024 + 1 - Buffer.byteLength(JSON.stringify(extra)));
  expect(limitResult(extra)).toMatchObject({
    isError: true,
    structuredContent: { code: 'RESULT_TOO_LARGE' },
  });
  // One extra digit occurs twice, once in each representation.
  rates[37]!.rate = 10;
  send.mockResolvedValueOnce(Response.json({ rates }));
  expect(await server.callTool(get, { date })).toMatchObject({
    isError: true,
    structuredContent: { code: 'RESULT_TOO_LARGE' },
  });
});
