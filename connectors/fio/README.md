# Fio banka

Read balances and transactions for one account per token. Both tools use HTTPS GET.
Neither changes the bank's last-read marker or creates payments.

## Try both tools offline

From the repository root, with Bun 1.5.0 and Node.js 22:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
node_modules/.bin/vitest run packages/provider-json connectors/fio
node --import ./connectors/fio/__tests__/provider.mjs --input-type=module <<'JS'
import { setTimeout as wait } from 'node:timers/promises';
import { mcpPackage } from './connectors/fio/dist/index.js';
const apiKey = 'g'.repeat(64);
const server = mcpPackage.createServer({ apiKey, headerName: 'Authorization', headerValue: apiKey });
await server.initialize();
try {
  const period = { from: '2025-01-03', to: '2025-01-04', limit: 25 };
  console.log((await server.callTool('fio_get_period', period)).structuredContent);
  await wait(30_000);
  const statement = { year: 2025, id: 7, summaryOnly: true };
  console.log((await server.callTool('fio_get_statement', statement)).structuredContent);
} finally {
  await server.close();
}
JS
```

The local provider returns the same synthetic CZK statement for both calls.
The first prints one transaction (`id: "9007199254740993"`, `amount: "-10.50"`)
and `hasMore: false`. After the 30-second cooldown, the second prints just the
summary. Both results include `openingBalance: "-0.00"`, `closingBalance: "-10.50"`,
`year: "2025"` and `id: "7"` as strings. `totalCount` is the number `1`.

The tests use synthetic statements and credentials. They exercise the Node stdio CLI
and MCP clients over loopback HTTP (2025-11-25 and 2026-07-28). HTTP tests cover
access checks and separate accounts. Direct server tests cover cancellation and
timeouts before dispatch, while awaiting headers and while reading the body.
The provider is replaced before network access. No live Fio account is tested.

## Connect an account

Create a **read-only** 64-character token for the account in Fio internet banking.
For a fixed account, store it in a file readable only by the server user. The connector accepts
ASCII letters, digits and `-._~`. Never pass a bank token as a tool argument.
Fio embeds it in the request path. Disable full URL logging in HTTP tracing,
proxies and monitoring. Restrict access to tool results, which contain financial data.

For stdio, configure the MCP client to run this command from the repository root:

```sh
MCP_UPSTREAM_CREDENTIAL_FILE="$HOME/.config/fio/read-token" \
  node connectors/fio/dist/cli.js --stdio
```

For HTTP, create a separate service token and start the server:

```sh
MCP_HOST=127.0.0.1 MCP_ALLOWED_HOSTS=127.0.0.1 MCP_PORT=8080 \
  MCP_ACCESS_TOKEN_FILE="$HOME/.config/fio/service-token" \
  MCP_UPSTREAM_CREDENTIAL_FILE="$HOME/.config/fio/read-token" \
  node connectors/fio/dist/cli.js --http
```

Connect to `http://127.0.0.1:8080/mcp` with `Authorization: Bearer <service-token>`.
For a remote deployment use TLS. Keep the service bearer separate from the bank
token. Every HTTP offer requires the service bearer.

- **Gateway supplies the bank token.** Set `fio` to the deployed `/mcp` URL in the
  [catalog deployment map](../../fixtures/deployment-endpoints.example.json).
  The generated `api_key` offer defaults to `shared`: the administrator supplies
  one token at installation. In `per_user` mode each user supplies their own.
  Omit `MCP_UPSTREAM_CREDENTIAL_FILE` from the HTTP command above. Gateway sends
  the mode in `X-MCP-Credential-Mode` and the unpadded base64url-encoded token in
  `X-MCP-Upstream-Credential` (`connector_base64url`). This header takes precedence
  over any server file. A missing `per_user` token always fails.
- **Server supplies a fixed bank token.** Keep the file in the HTTP command and
  create a separate catalog offer with a stable ID, `auth.type: none` and only
  `shared` mode. Gateway omits the upstream credential header. All authorized
  callers can read the account in the file.

See [runtime configuration](../../docs/runtime.md).

## Tool calls

Example `tools/call` parameters:

```json
{"name":"fio_get_period","arguments":{"from":"2025-01-03","to":"2025-01-04","limit":25}}
```

```json
{"name":"fio_get_statement","arguments":{"year":2025,"id":7,"summaryOnly":true}}
```

Dates are inclusive calendar days (`YYYY-MM-DD`). The statement year and positive
statement number are integers. Both tools return `currency`, `from`, `to`,
`openingBalance`, `closingBalance`, `totalCount` and available `year` and `id`.
Amounts, identifiers and payment symbols are strings to preserve precision and
leading zeros. Timestamps use the Prague calendar day. Each transaction includes
`id`, `date`, `amount`, `currency` and any constant, variable or specific symbol.
Account numbers, names and messages are omitted. The text result contains the same
JSON as `structuredContent`.

Use `summaryOnly: true` without `limit` or `cursor` for balances and count alone.
Otherwise the default is 50 transactions in bank order (`limit`: 1–100).
If `hasMore` is true, repeat the selection after 30 seconds with the returned
`nextCursor` as `cursor`. Each call downloads and validates the whole statement.
If two transactions share a numeric ID, both tools return `INVALID_RESPONSE`
without balances or transactions, even for summaries or duplicates outside the
requested page. Leading zeros do not distinguish IDs.
The connector keeps no statement cache. If the selection, visible data, order or
cursor position changes, `STALE_CURSOR` tells you to discard all previous pages.
Wait 30 seconds, then restart without a cursor. `retryable: false` means you
cannot reuse that cursor; `retryAfterSeconds` applies to the new request.

## Limits and recovery

- Both tools share a per-token limit in one server process. Use one process per
  token. The server refuses redirects and rejects early calls without queuing them.
  It blocks the token at dispatch and for 30 seconds after receiving response
  headers or after the pending request fails or is cancelled. System clock changes
  do not affect this interval. Calls rejected or cancelled before dispatch do not
  extend it.
- Early calls and bank throttling (409/429) return `retryAfterSeconds`. While
  waiting for headers, 30 seconds is a lower bound. You may need to retry again.
- The 20-second deadline covers the download, queue and statement processing.
  Each `provider-json` instance admits ten calls across all tokens and connectors,
  including downloads, queued responses and up to two running Node.js workers.
  At capacity, the server returns `SERVICE_BUSY` with `retryable: true` before
  contacting Fio. Retry after 30 seconds. Refusal starts no token cooldown.
  The server never retries automatically. Cancellation stops processing immediately
  and preserves the cooldown for requests already sent.
- For HTTP 413 or a response over 16 MiB after decompression, use `fio_get_period`
  with shorter date ranges, even if you started with `fio_get_statement`.
  Lowering `limit` reduces only the MCP result (128 KiB including both
  representations). Fio still sends the whole statement.
- For 401/403 check the token and permissions. For 422 authorize access to older
  transactions with strong authentication in Fio internet banking.

See the [Fio API manual](https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf).
