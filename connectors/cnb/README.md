# Czech National Bank (ČNB)

Read [daily exchange rates](https://api.cnb.cz/cnbapi/api-docs) and convert a
foreign amount to Czech crowns. Both tools are read-only. Only the date and
`lang=EN` go to the bank. Filtering and conversion happen locally.

## Try both tools offline

From the repository root with Bun 1.5.0 and Node.js 22:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
node_modules/.bin/vitest run connectors/cnb
node --import ./connectors/cnb/__tests__/provider.mjs --input-type=module <<'JS'
import { mcpPackage } from './connectors/cnb/dist/index.js';
const server = mcpPackage.createServer(null);
await server.initialize();
try {
  const query = { date: '2025-01-05', currency: 'PHP' };
  console.log((await server.callTool('cnb_get_rates', query)).structuredContent);
  console.log((await server.callTool('cnb_convert_to_czk', { ...query, amount: '200' })).structuredContent);
} finally {
  await server.close();
}
JS
```

The test provider supplies one Philippine peso quote. On Sunday, January 5,
the applicable rate was 42.045 CZK per 100 PHP from Friday, January 3.
The conversion returns:

```json
{
  "requestedDate": "2025-01-05",
  "validFor": "2025-01-03",
  "currency": "PHP",
  "amount": "200",
  "rate": "42.045",
  "rateAmount": 100,
  "amountCzk": "84.09"
}
```

- `cnb_get_rates` accepts `{}` for the full list, or an optional `currency`
  (three ASCII letters, case-insensitive). Each entry in `rates` has
  `currencyCode`, `amount` (units per quote) and `rate` (CZK as a string).
- `cnb_convert_to_czk` requires `currency` and `amount`. Use a decimal string
  with up to 24 integer digits and 12 fractional digits, e.g. `"-10.50"`.
  The connector computes `amount × rate / rateAmount` exactly and rounds once
  to two decimal places. Ties round away from zero. Zero is always `"0.00"`.

Both tools accept an optional `date` (`YYYY-MM-DD`, default today in
`Europe/Prague`). Check `validFor` for weekends and holidays. Missing rates,
unlisted currencies, duplicate codes and inconsistent dates return errors.
The connector accepts positive numeric quotes with up to 24 integer and 24
fractional digits in plain decimal notation and positive integer multipliers
of up to 15 digits.

## Connect a client to the live service

For stdio, run `node connectors/cnb/dist/cli.js --stdio` from the repository root.
ČNB requires no account or API key. For HTTP, use a separate service token:

```sh
export MCP_ACCESS_TOKEN="$(openssl rand -hex 32)"
MCP_HOST=127.0.0.1 MCP_ALLOWED_HOSTS=127.0.0.1 MCP_PORT=8080 \
  node connectors/cnb/dist/cli.js --http
```

Configure the client with `http://127.0.0.1:8080/mcp` and `Authorization: Bearer`
followed by a space and the service token. For remote use, provide TLS and add
the public `/mcp` URL under `cnb` in the [deployment map](../../fixtures/deployment-endpoints.example.json).
The catalog supports shared mode only.

Each call makes at most one HTTPS GET, refuses redirects and has a 20-second
deadline including download, queue time and conversion. Each response runs in
a fresh Node.js worker. Each `provider-json` instance admits ten calls across
connectors, including downloads, queued responses and up to two running workers.
Cancellation stops processing immediately. The decompressed response limit is 1 MiB.
The combined text and structured result limit is 128 KiB. Errors include
`code`, `message`, `retryable` and, for transient failures, `retryAfterSeconds`.
At capacity, the server returns `SERVICE_BUSY` with `retryable: true` before contacting CNB. Retry after
60 seconds. The server never retries automatically.

Tests replace the bank at the fetch boundary. They cover dates, decimal
precision, invalid replies, cancellation, limits, HTTP access control and both
tools over Node stdio and HTTP (2025-11-25 and 2026-07-28). To check the
public API separately, compare the live tools with the
[Sunday list](https://api.cnb.cz/cnbapi/exrates/daily?date=2025-01-05&lang=EN)
and [New Year's Day list](https://api.cnb.cz/cnbapi/exrates/daily?date=2025-01-01&lang=EN)
(`validFor` should be `2024-12-31` for the latter).
