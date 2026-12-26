# VIES VAT checks

`vies_check_vat` checks one VAT number against the European Commission's
[VAT Information Exchange System](https://ec.europa.eu/assets/taxud/vow-information/swagger_publicVAT.yaml).
This read-only tool sends only `countryCode` and `vatNumber` in one HTTPS
POST to `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number`.

Pass both fields as strings. Separate the country prefix from the number,
keep leading zeros and use 1–12 ASCII letters or digits for `vatNumber`.
The connector trims surrounding whitespace and uppercases both fields.
Supported codes: `AT BE BG CY CZ DE DK EE EL ES FI FR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI`.
Use `EL` for Greece and `XI` for Northern Ireland.

## Try three outcomes offline

From the repository root, install dependencies with Bun 1.5.0 and build
with Node.js 22. With dependencies installed, the tests and example run
without contacting VIES.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
node_modules/.bin/vitest run connectors/vies
node --import ./connectors/vies/__tests__/provider.mjs --input-type=module <<'JS'
import { mcpPackage } from './connectors/vies/dist/index.js';
const server = mcpPackage.createServer(null);
await server.initialize();
try {
  for (const vatNumber of ['100', '200', '301']) {
    const check = await server.callTool('vies_check_vat', { countryCode: 'CZ', vatNumber });
    console.log(check.structuredContent);
  }
} finally {
  await server.close();
}
JS
```

The local provider returns `valid: true` for `100` and `valid: false` for `200`.
Both results include the matching `countryCode`, `vatNumber` and VIES
timestamp `requestDate`. VIES may also supply `name`, `address` and
`requestIdentifier`. Empty values and `---` are omitted. No requester
details are sent, so a confirmation identifier is not guaranteed.

For `301`, the registry is unavailable. Even with HTTP 200, the tool returns
`isError: true` and no validity decision. Read `code`, `message` and
`retryable` in `structuredContent` or the identical JSON text. For temporary
failures, wait `retryAfterSeconds` (60 seconds) before retrying. Check the
cause of other errors first. The connector never retries or follows redirects.
Each check has 20 seconds including download, queue time and validation.
Each response runs in a fresh Node.js worker. Each `provider-json` instance admits
ten calls across connectors, including downloads, queued responses and up to
two running workers. Cancellation stops processing immediately.
At capacity, the server skips the VIES request and returns `SERVICE_BUSY` with `retryable: true` and no VAT
decision. Retry after 60 seconds. The server never retries automatically.
Limits: 1 MiB decompressed response and 128 KiB combined tool output.

## Connect to VIES

For stdio use `node connectors/vies/dist/cli.js --stdio`. VIES requires no
provider key. HTTP clients must authenticate to the MCP service:

```sh
export MCP_ACCESS_TOKEN="$(openssl rand -hex 32)"
MCP_HOST=127.0.0.1 MCP_ALLOWED_HOSTS=127.0.0.1 MCP_PORT=8080 \
  node connectors/vies/dist/cli.js --http
```

Use `http://127.0.0.1:8080/mcp` with `Authorization: Bearer <MCP_ACCESS_TOKEN>`.
For remote access, configure TLS and explicitly add the public `/mcp` URL
under `vies` in the [deployment map](../../fixtures/deployment-endpoints.example.json).
The catalog offers shared mode only.

## Test coverage

Offline tests exercise validation, registry errors, mismatched replies,
cancellation, size limits and real MCP clients over Node stdio and HTTP
(`2025-11-25` and `2026-07-28`). Only the provider request is simulated.

For a separate public check, POST JSON such as `{"countryCode":"CZ","vatNumber":"301"}`
to `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-test-service`.
The [official test cases](https://ec.europa.eu/taxation_customs/vies/checkVatTestService.wsdl)
cover valid and invalid numbers (`100`, `200`), input errors (`201`, `202`),
outages and timeout (`300`–`302`), blocks (`400`, `401`) and concurrency
limits (`500`, `501`, `600`, `601`). CI uses local examples only.
