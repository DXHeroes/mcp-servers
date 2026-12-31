# Runtime interfaces

From the root, run `bun install --frozen-lockfile --ignore-scripts` and `bun run build`
with Bun 1.5.0. Use Node.js 22 to run the compiled code. Every connector package exports its
existing authoring interface and a `mcp-<id>` executable. From this workspace, run
`node connectors/toggl/dist/cli.js --http` or `--stdio` (replace `toggl` with a connector ID).
The runtime supports MCP clients using `2026-07-28` and `2025-11-25`.

HTTP serves `/mcp` using stateless requests, with one connector instance per request. Health is
`GET /health`. Diagnostics use stderr; stdout in stdio mode contains only JSON-RPC.

| Input | Meaning |
| --- | --- |
| `MCP_ACCESS_TOKEN` or `MCP_ACCESS_TOKEN_FILE` | Mandatory transport bearer token for HTTP. |
| `MCP_UPSTREAM_CREDENTIAL` or `MCP_UPSTREAM_CREDENTIAL_FILE` | Optional shared upstream secret; required to perform credentialed operations without a request secret. |
| `MCP_HOST`, `MCP_PORT` | Bind address and port; defaults `0.0.0.0`, `8080`. |
| `MCP_ALLOWED_HOSTS` | Required comma-separated hostnames; ports are ignored, wildcards unsupported. IPv6 uses brackets. |
| `MCP_ALLOWED_ORIGINS` | Allowed exact origins, including scheme and port; absent Origin is accepted. Default allows no browser origin. |
| `MCP_LOCAL_TEST_MODE=true` | Allows tokenless testing only when explicitly bound to `127.0.0.1` or `::1`. |

A file and environment value for the same secret are mutually exclusive. Files may have one
trailing newline. Read-only secret mounts work with arbitrary UIDs when the file permissions
permit that UID to read them. Supply upstream secrets using the connector's existing credential
format, without adding transport authentication to them.

HTTP authentication is `Authorization: Bearer <transport token>`. Upstream credentials use
`X-MCP-Upstream-Credential: <canonical unpadded base64url UTF-8 secret>`. The mode header is
`X-MCP-Credential-Mode: shared|per_user`; absence means shared. Personal mode requires an explicit
request secret even when deployment credentials exist. Shared mode uses a request secret when
provided, otherwise the deployment secret. Duplicate reserved headers, invalid modes, malformed
base64url and invalid UTF-8 are refused. Transport identity is never passed to the connector.
ByzData needs no upstream credential but its HTTP listener still requires transport authentication.
In stdio mode credentials are process-bound environment/file inputs; there is no HTTP bearer.
The standalone `GET /health` response is deliberately credential-free readiness metadata and
contains no connector or upstream detail; protect it with network policy if even readiness must be
private. Bundle health has its own authenticated edge behavior described in `bundle.md`.

Bodies are limited to 2 MiB; headers to 64 KiB; at most 128 requests are admitted concurrently.
The 60-minute deadline starts when the HTTP server receives the request headers. It includes
reading the body and initializing the connector. If that deadline expires during setup, HTTP
returns `504` with `request_deadline_exceeded` and the tool never starts. Disconnecting during
initialization also prevents dispatch. Over stdio, each operation gets its own 60-minute limit.

An operation can also time out after five minutes without progress. On expiry the adapter
signals cancellation and returns the MCP error `Request cancelled or deadline exceeded`.
HTTP allows one second to send the error before closing a stalled connection. A timeout or
disconnect cannot confirm whether a write took effect. Check every possible destination
account before trying again. Never retry a write automatically.

Gemini polling resets the idle timer only. The client receives notifications if it supplies
a progress token. A failed notification cancels only that request. Once a Gemini interaction
ID exists, cancellation attempts a separately bounded five-second provider cancel. Work may
continue at the provider if that attempt fails. PostgreSQL retains its 32-second client
deadline per operation plus bounded connection cleanup.

Before closing the connector, the runtime waits for initialization, pending DNS lookups,
parallel reads, response stream cancellation and worker exit. On SIGTERM, SIGINT or loss
of the stdio connection (including oversized input), the CLI gives cleanup ten seconds.
Repeated signals keep the original deadline. The CLI exits with status 1 if shutdown fails
or the process is still running at that point. The HTTP server's `close()` waits for all
pending requests and rejects with `MCP runtime shutdown failed` if any fails to close.

Clients with shorter deadlines must explicitly request progress and own a transport they can
close when cancelling a legacy stateless call. A catalog entry cannot grant execution budgets.

## Catalog

`node packages/catalog/dist/cli.js` serves `GET /catalog/v1/servers` from the explicitly mounted
JSON/YAML file named by `MCP_CATALOG_MANIFEST`. Use its own `MCP_ACCESS_TOKEN[_FILE]`, or explicitly
set `MCP_CATALOG_PUBLIC=true` for public metadata. Connector transport tokens remain separate.
Host/origin and listener settings are the same as above. `GET /health` reports source readiness.
Every request reloads the file; invalid updates retain the previous snapshot internally but return
503 for discovery and readiness until a complete valid file is available. Empty valid manifests
publish an empty offer list. No filesystem contents, secret values, Docker APIs or network scans
are exposed.

The frozen schema is `packages/catalog/schema/catalog-discovery.schema.json` (Elastic-2.0).
The shared contract fixture is `fixtures/catalog.v1.json`. Duplicate IDs, unsafe URLs, malformed
UTF-8, YAML aliases/duplicates and the 2 MiB byte limit are also checked at runtime. Explicit private
network deployment URLs are allowed; consuming gateways enforce their own outbound policy.
Discovery is not a live health check and never installs, builds or runs the advertised code.

Generate a manifest from an explicit deployment map:
`node scripts/catalog-manifest.mjs fixtures/deployment-endpoints.example.json`.
Replace every example URL with an actual deployment endpoint. The generator never guesses
localhost endpoints. API-key connectors advertise `connector_base64url` delivery and both
shared/personal modes; OAuth service offers use per-user mode only; ByzData advertises none/shared. Documentation URL fragments are removed to
match the discovery URL contract.

## Containers and validation

Build `docker build -f Dockerfile.connector --build-arg CONNECTOR=toggl -t mcp-toggl .` or
`docker build -f Dockerfile.catalog -t mcp-catalog .`. Connector IDs are validated against checked-in workspace package metadata; unknown IDs are
refused. Containers install dependencies at build time, run as UID 65532, support arbitrary UIDs,
and run with `--read-only --cap-drop ALL --security-opt no-new-privileges`. Override the connector
command with `--stdio` for local clients. TLS termination belongs to the deployment ingress.
Never expose a connector bearer token over an untrusted plaintext network.

`bun run check` includes SDK tests over HTTP and stdio. For the separate CI image suite,
start Docker with Buildx and run `bun run check:images` from the root. You also need Python 3
and OpenSSL. The suite creates its own PostgreSQL database and a [local HTTPS server](../scripts/smoke-provider.mjs)
for Toggl, Fio, CNB and VIES. It uses synthetic credentials and needs no provider accounts
or host database. Only the relay publishes a port, on `127.0.0.1`.

The suite builds and starts each connector image. SDK clients check every HTTP route with
`2025-11-25` and `2026-07-28`, including each OAuth service. Connectors without OAuth also
run over stdio. Missing images or routes, empty tool lists and tool names that differ from
`fixtures/image-tools.json` fail the check.

The [finance client](../scripts/finance-smoke.mjs) makes 56 additional tool calls on the
same images: 12 for Fio, 19 for CNB and 25 for VIES. It uses both HTTP protocol versions
and launches a separate stdio container on the internal network. Two requests hit Fio's
cooldown, so only 54 requests should reach the local HTTPS server. The suite checks exact
amounts, shared and personal tokens, decompressed size limits, duplicate JSON keys, redirects and
three 20-second deadlines. Each stalled connection must close while its connector is running.

The suite runs `SELECT 42`, calls `toggl_me` and checks that Toggl rejects an untrusted
certificate. It also tests catalog manifest reload and recovery, the [bundle](bundle.md)
and the CRM image with a file secret. Set `MCP_CONTAINER_RECEIPT` to a file path to save
connector image IDs, route checks, call counts by transport and provider events. The suite
checks those events against each expected request and cancellation. It cleans up on success
or failure and publishes no images.

The optional [trusted polyglot bundle](bundle.md) supervises prepared Node/Python
MCP projects and builtin CLIs behind the same discovery contract. Separate
containers remain the default; bundled projects share one security boundary.

## Service endpoints

A package that serves several services can supply a static endpoint registry as the third
argument of `createConnectorHttpServer(package, config, endpoints)`, or of
`runConnectorCli(package, args, endpoints)`:

```ts
const endpoints = [
  { path: '/tasks/mcp', package: tasksPackage, auth: 'oauth' as const },
  { path: '/calendar/mcp', package: calendarPackage, auth: 'oauth' as const },
];
```

Each route constructs its own package server with the current request's credential. Only
registered paths are served; there is no implicit `/mcp` alias when a registry is supplied.
Duplicate, ambiguous and reserved paths fail before the listener starts. Packages without a
registry retain `/mcp` and their existing credential behavior. Registry CLIs require `--http`.

An `auth: 'oauth'` route requires `X-MCP-Credential-Mode: per_user` and an explicit access token
in `X-MCP-Upstream-Credential` (canonical unpadded base64url UTF-8). It never falls back to
`MCP_UPSTREAM_CREDENTIAL`, even when that shared value is configured. Whitespace and non-ASCII
bytes are refused in OAuth access tokens. The service bearer stays in `Authorization`; it is
not the user's upstream access token. A connector does not perform OAuth code exchange or
receive a refresh token or client secret.

Service registration alone does not add OAuth offers to the discovery manifest; the catalog
contract and gateway support must be deployed before advertising those offers.

## Provider authentication refusal

OAuth connector implementations can throw `UpstreamCredentialInvalidError` from
`@dxheroes/mcp-runtime` after the provider definitively refuses the user's credential before
performing the requested operation. The runtime returns a JSON-RPC error with code `-32050`,
a constant message and data:

```json
{"io.dxheroes.connector/error":{"version":1,"reason":"upstream_credential_invalid"}}
```

This is independent of HTTP 401, which denotes the connector's service authentication.
The gateway can refresh the user's token and replay once after this signal. Do not use it for
insufficient permissions, 429, 5xx, a timeout, or a write whose result is uncertain. Never attach
provider response text, headers, credentials or nested causes to the error.

The manifest generator accepts **offer IDs**, which can differ from the image/package ID.
For the Google package, use `google-tasks` mapped to the complete deployment URL ending in
`/tasks/mcp`. Its OAuth endpoints and scopes come from the service package's public metadata;
there is no root `google` API-key offer. Existing one-service packages retain their IDs and
authentication. A package declaring an OAuth endpoint must also supply provider defaults.
The delivery extension is a coordinated discovery-v1 snapshot amendment: gateways must support
it before the new source is enabled. Keep OAuth offers separate from an existing catalog until
all consumers are compatible. Schema acceptance is not proof of a live OAuth connection.

## Selected OAuth provider context

An OAuth package can declare `oauthDefaults.providerExtraFields: ['api_domain']` in its public
metadata. The catalog preserves that explicit selection; the gateway pins it on a managed
preset, selects it from token responses and stores it encrypted with the user's credential.
The only currently supported field is `api_domain`, an HTTPS origin without user information,
query, fragment or an API path, at most 2,048 characters. A provider implementation must further
restrict permitted provider hostnames before sending credentials to this origin.

The optional `X-MCP-Upstream-Context` header carries unpadded canonical base64url UTF-8 JSON:
`{"version":1,"providerExtras":{"api_domain":"https://tenant.example.test"}}`.
The decoded envelope is limited to 4,096 bytes. The runtime validates the strict shape before
creating a connector and supplies the selected values as `ApiKeyConfig.providerExtras`.
The access token remains `ApiKeyConfig.apiKey`; the service bearer is never part of that object.
Duplicate headers, malformed encodings, unknown fields and fields not declared by the OAuth
endpoint are refused. The declaration is copied at registration and cannot be expanded by a
later mutation of package metadata. Legacy API-key endpoints refuse context headers.

This mechanism supplies provider context; it does not implement a new provider or register an
OAuth application. Keep OAuth offers requiring it separate from consumers whose strict catalog
schema predates the optional field, and install compatible gateway/runtime binaries first.


## Synchronous OAuth tool budgets

Google Tasks, Outlook, Microsoft Teams and the internal Slack bridge use `withToolCallDeadline` from the kit for one 20-second
logical call budget, including provider preparation and multi-request work. The
helper combines caller cancellation, a timer and monotonic checks. It races work
that cannot observe cancellation, then prevents delayed DNS completion from
dispatching HTTP after that scope has expired. Nested budgets cannot extend their
parent. The standard runtime budget for unrelated long-running tools is unchanged.

These OAuth clients pass `maxRedirects: 0` to `safeFetch`. Its own redirect loop
is controlled by that option; `RequestInit.redirect` alone does not configure it.
A service-owned bearer and a user's provider bearer must never be interchangeable.
