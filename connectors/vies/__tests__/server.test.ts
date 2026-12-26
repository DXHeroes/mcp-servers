import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mcpPackage } from '../src/index.js';

const tool = 'vies_check_vat';
const query = { countryCode: 'CZ', vatNumber: '0001A' };
const answer = { ...query, requestDate: '2024-02-29T12:30:01.123Z', valid: true };
const send = vi.fn<typeof fetch>();
const server = mcpPackage.createServer(null);
async function expectError(pending: Promise<unknown>, code: string, retryable = false) {
  const result = await pending;
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { code, retryable, ...(retryable ? { retryAfterSeconds: 60 } : {}) },
  });
  const data = (result as { structuredContent: object }).structuredContent;
  expect(data).not.toHaveProperty('valid');
  if (!retryable) expect(data).not.toHaveProperty('retryAfterSeconds');
  expect(result).toEqual({
    isError: true,
    structuredContent: data,
    content: [{ type: 'text', text: JSON.stringify(data) }],
  });
  expect(JSON.stringify(result)).not.toContain('private');
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', send.mockReset());
  await server.initialize();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await server.close();
});

it.each([
  '"valid":true,"valid":false',
  '"valid":false,"va\\u006cid":true',
  '"valid":false,"vat\\u004eumber":"0001A"',
  '"valid":false,"actionSucceed":false,"actionSucceed":true',
  '"valid":false,"errorWrappers":[{"error":"MS_UNAVAILABLE"}],"errorWrappers":[]',
  '"valid":false,"errorWrappers":[{"error":"IP_BLOCKED","error":"TIMEOUT"}]',
  '"valid":false,"extra":{"nested":{"x":1}},"extra":{}',
  '"valid":false,"extra":[{"":"","":""}]',
])('rejects duplicate names in %s', async (fields) => {
  const raw = JSON.stringify({ ...answer, name: 'private' }).replace('"valid":true', fields);
  send.mockResolvedValueOnce(new Response(raw));
  await expectError(server.callTool(tool, query), 'INVALID_RESPONSE');
  expect(send).toHaveBeenCalledOnce();
});

it('rejects a numeric VAT number matching the requested digits', async () => {
  send.mockResolvedValueOnce(Response.json({ ...answer, vatNumber: 100 }));
  await expectError(server.callTool(tool, { ...query, vatNumber: '100' }), 'INVALID_RESPONSE');
});

it('accepts repeated names across objects and ignores punctuation inside strings', async () => {
  const extra = String.raw`[{"":"a: \"valid\":false","a":1},{"":"\\","a":2},[{"b\\\"c\\":"x:y"}]]`;
  const raw = JSON.stringify(answer).replace('"valid":true', `"extra":${extra},"valid":false`);
  send.mockResolvedValueOnce(new Response(raw));
  expect(await server.callTool(tool, query)).toMatchObject({
    structuredContent: { ...answer, valid: false },
  });
});

it('honours cancellation after EOF', async () => {
  const controller = new AbortController();
  const response = Response.json(answer);
  send.mockResolvedValueOnce(response);
  const pending = server.callTool(tool, query, { signal: controller.signal });
  await setImmediate();
  expect(response.bodyUsed && !response.body?.locked).toBe(true);
  controller.abort();
  await expectError(pending, 'CANCELLED');
  expect(send).toHaveBeenCalledOnce();
});

it.each([302, 400, 403, 408, 429, 500, 503])(
  'discards HTTP %i without another request',
  async (status) => {
    const cancel = vi.fn();
    send.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status }));
    const retry = status === 408 || status === 429 || status >= 500;
    await expectError(
      server.callTool(tool, query),
      status === 429 ? 'RATE_LIMITED' : retry ? 'UPSTREAM_UNAVAILABLE' : 'UNEXPECTED_STATUS',
      retry,
    );
    expect(send).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  },
);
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
  await expectError(server.callTool(tool, query), 'UPSTREAM_UNAVAILABLE', true);
  await expectError(server.callTool(tool, query), 'READ_FAILED', true);
});
it('rejects invalid UTF-8', async () => {
  send.mockResolvedValueOnce(new Response(new Uint8Array([255])));
  await expectError(server.callTool(tool, query), 'INVALID_RESPONSE');
});
it('cancels before dispatch', async () => {
  await expectError(server.callTool(tool, query, { signal: AbortSignal.abort() }), 'CANCELLED');
  expect(send).not.toHaveBeenCalled();
});
it.each(['timeout', 'cancel'])('interrupts a stalled response on %s', async (event) => {
  const controller = new AbortController();
  const cancel = vi.fn();
  send.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 7000));
    return new Response(new ReadableStream({ cancel }));
  });
  const pending = server.callTool(tool, query, { signal: controller.signal });
  await vi.advanceTimersByTimeAsync(19999);
  expect(cancel).not.toHaveBeenCalled();
  if (event === 'cancel') controller.abort(new Error('private'));
  else await vi.advanceTimersByTimeAsync(1);
  await expectError(pending, event === 'cancel' ? 'CANCELLED' : 'TIMEOUT', event === 'timeout');
  expect(cancel).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
it('bounds waiting for response headers', async () => {
  send.mockImplementationOnce(() => new Promise(() => {}));
  const pending = server.callTool(tool, query);
  await vi.advanceTimersByTimeAsync(20000);
  await expectError(pending, 'TIMEOUT', true);
});
it('accepts 1 MiB and cancels one byte over without Content-Length', async () => {
  const full = JSON.stringify(answer).padEnd(1024 * 1024);
  const cancel = vi.fn();
  send.mockResolvedValueOnce(new Response(full)).mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(Buffer.from(full));
          c.enqueue(Buffer.from(' '));
        },
        cancel,
      }),
    ),
  );
  expect(await server.callTool(tool, query)).toMatchObject({ structuredContent: answer });
  await expectError(server.callTool(tool, query), 'RESPONSE_TOO_LARGE');
  expect(cancel).toHaveBeenCalledOnce();
});
it('allows exactly 128 KiB across both representations and rejects one byte more', async () => {
  const name = `${'Č'.repeat(32696)}x`;
  // A newline becomes two bytes in JSON and three in the nested text.
  const larger = name.replace('Č', '\n');
  for (const [value, bytes] of [
    [name, 131072],
    [larger, 131073],
  ] as const) {
    const data = { ...answer, name: value };
    const expected = {
      structuredContent: data,
      content: [{ type: 'text', text: JSON.stringify(data) }],
    };
    expect(Buffer.byteLength(JSON.stringify(expected))).toBe(bytes);
    send.mockResolvedValueOnce(Response.json(data));
    if (bytes === 131072) expect(await server.callTool(tool, query)).toEqual(expected);
    else await expectError(server.callTool(tool, query), 'RESULT_TOO_LARGE');
  }
});

it('rejects unknown tools and invalid input before dispatch', async () => {
  await expectError(server.callTool('other', query), 'UNKNOWN_TOOL');
  for (const args of [
    null,
    [],
    {},
    { ...query, requesterVatNumber: '1' },
    { ...query, url: 'private' },
    ...['GB', 'GR', 'US', 'xı', 'ß', 1, undefined].map((countryCode) => ({
      ...query,
      countryCode,
    })),
    ...['', ' ', 'X Y', 'A-B', '１', 'ß', 'ı', '1234567890123', 1, null, undefined].map(
      (vatNumber) => ({ ...query, vatNumber }),
    ),
  ])
    await expectError(server.callTool(tool, args), 'INVALID_INPUT');
  expect(send).not.toHaveBeenCalled();
});

it('supports all VIES countries with up to 12 characters', async () => {
  for (const countryCode of 'AT BE BG CY CZ DE DK EE EL ES FI FR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI'.split(
    ' ',
  )) {
    const args = { countryCode, vatNumber: countryCode === 'XI' ? '0' : '0123456789AB' };
    send.mockResolvedValueOnce(Response.json({ ...answer, ...args }));
    expect(await server.callTool(tool, args)).toMatchObject({
      structuredContent: { ...args, valid: true },
    });
  }
});

it.each(['100', '200'])(
  'keeps only available details for CZ%s without actionSucceed',
  async (vatNumber) => {
    const args = { countryCode: 'CZ', vatNumber };
    const expected = {
      ...answer,
      ...args,
      valid: vatNumber === '100',
      ...(vatNumber === '100'
        ? { name: 'Example', address: 'Street 1', requestIdentifier: '001' }
        : {}),
    };
    send.mockResolvedValueOnce(
      Response.json({
        name: ' --- ',
        address: '---',
        requestIdentifier: ' ',
        ...expected,
        errorWrappers: [],
        extra: 'private',
      }),
    );
    expect(await server.callTool(tool, args)).toEqual({
      structuredContent: expected,
      content: [{ type: 'text', text: JSON.stringify(expected) }],
    });
  },
);

it.each([
  ['201', 'INVALID_INPUT', false],
  ['202', 'INVALID_REQUESTER_INFO', false],
  ['300', 'SERVICE_UNAVAILABLE', true],
  ['301', 'MS_UNAVAILABLE', true],
  ['302', 'TIMEOUT', true],
  ['400', 'VAT_BLOCKED', false],
  ['401', 'IP_BLOCKED', false],
  ['500', 'GLOBAL_MAX_CONCURRENT_REQ', true],
  ['501', 'GLOBAL_MAX_CONCURRENT_REQ_TIME', true],
  ['600', 'MS_MAX_CONCURRENT_REQ', true],
  ['601', 'MS_MAX_CONCURRENT_REQ_TIME', true],
] as const)('handles HTTP 200 errors for CZ%s', async (vatNumber, error, retryable) => {
  send.mockResolvedValueOnce(Response.json({ actionSucceed: false, errorWrappers: [{ error }] }));
  await expectError(server.callTool(tool, { countryCode: 'CZ', vatNumber }), error, retryable);
});

it.each([
  { valid: undefined },
  { valid: 'false' },
  { valid: 0 },
  { countryCode: 'DE' },
  { vatNumber: '1A' },
  { vatNumber: 1 },
  { requestDate: undefined },
  { requestDate: '2025-02-29T01:00:00Z' },
  { requestDate: '2024-01-01' },
  { requestDate: '2024-01-01T25:00:00Z' },
  { requestDate: '2024-02-29T12:00:00+25:00' },
  { name: 1 },
  { address: null },
  { requestIdentifier: [] },
  { actionSucceed: false },
  { actionSucceed: 'true' },
  { errorWrappers: {} },
  { errorWrappers: null },
  { errorWrappers: [{}] },
  { errorWrappers: [{ error: 1 }] },
])('never infers invalidity from inconsistent data %j', async (change) => {
  send.mockResolvedValueOnce(Response.json({ ...answer, valid: false, ...change }));
  await expectError(server.callTool(tool, query), 'INVALID_RESPONSE');
});
it('rejects malformed entries even after a blocking error', async () => {
  send.mockResolvedValueOnce(
    Response.json({
      ...answer,
      errorWrappers: [{ error: 'VAT_BLOCKED' }, ...Array(10000).fill(null)],
    }),
  );
  await expectError(server.callTool(tool, query), 'INVALID_RESPONSE');
});
it.each([true, false])('gives errors precedence over valid: %s', async (valid) => {
  for (const [errors, code, retry] of [
    [['MS_UNAVAILABLE'], 'MS_UNAVAILABLE', true],
    [['TIMEOUT', 'VAT_BLOCKED'], 'VAT_BLOCKED', false],
    [['private', 'TIMEOUT'], 'UNKNOWN_ERROR', false],
  ] as const) {
    send.mockResolvedValueOnce(
      Response.json({
        ...answer,
        valid,
        actionSucceed: true,
        errorWrappers: errors.map((error) => ({ error })),
      }),
    );
    await expectError(server.callTool(tool, query), code, retry);
  }
});
it.each(['null', '[]', '{', '{}'])('rejects malformed or incomplete JSON: %s', async (body) => {
  send.mockResolvedValueOnce(new Response(body));
  await expectError(server.callTool(tool, query), 'INVALID_RESPONSE');
});

it('posts only the normalized VAT number and country and preserves leading zeros', async () => {
  send.mockResolvedValueOnce(Response.json(answer));
  expect(await server.callTool(tool, { countryCode: ' cz ', vatNumber: ' 0001a ' })).toEqual({
    structuredContent: answer,
    content: [{ type: 'text', text: JSON.stringify(answer) }],
  });
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: expect.any(AbortSignal),
      body: JSON.stringify(query),
    },
  );
});
