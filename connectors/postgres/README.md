# PostgreSQL connector

Bounded PostgreSQL query and explicit SQL execution tools. Connection details stay in the connector
credential channel and are never tool arguments.

## Integration tests

Use a **disposable PostgreSQL server** for integration tests, including `bun run check` and
`bun run test` from the workspace root. Set `POSTGRES_TEST_HOST`, `POSTGRES_TEST_PORT`,
`POSTGRES_TEST_USER` and `POSTGRES_TEST_PASSWORD` explicitly. With an unset or empty host,
the suite tries `host.docker.internal` then `localhost`, using the first server where the
role can run `SELECT 1` in `postgres`. The default port is 5432; user and password both
default to `postgres`.

The role must be able to connect to `postgres`, create and drop test databases and terminate
their sessions. Cleanup can also force-drop `mcp_postgres_pkg_test` regardless of age and
matching `mcp_postgres_pkg_test_<timestamp>_<pid>_<suffix>` databases at least six hours old.

CI runs `bun run check` on pull requests and `main` with a disposable PostgreSQL 17 service.
Docker assigns a random port on `127.0.0.1`. One test checks how the connector handles the
password `postgres` and skips other passwords.

To run the same checks locally, install the workspace dependencies first. Run this block from
the repository root with a local Docker daemon. The subshell removes the container on exit.

```sh
sh -eu <<'SH'
db=$(docker run -d --tmpfs /var/lib/postgresql/data:rw,size=512m \
  -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=postgres \
  postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325)
trap 'docker rm -fv "$db" >/dev/null' EXIT
address=$(docker port "$db" 5432/tcp)
case "$address" in 127.0.0.1:*) ;; *) exit 1 ;; esac
tries=0
until docker exec "$db" pg_isready -t 1 -h 127.0.0.1 -U postgres -d postgres; do
  tries=$((tries + 1))
  [ "$tries" -lt 15 ] || exit 1
  sleep 1
done
export POSTGRES_TEST_HOST=127.0.0.1 POSTGRES_TEST_PORT="${address##*:}"
export POSTGRES_TEST_USER=postgres POSTGRES_TEST_PASSWORD=postgres POSTGRES_TEST_REQUIRED=true
bun run check
SH
```

Any nonempty `POSTGRES_TEST_REQUIRED` value (even `false`) fails the suite if no server
passes the probe. Unsetting it only allows a skip when the probe fails. To run without
a database, first verify that the loopback port below is unused, then set these variables
in the shell where you run the tests:

```sh
export POSTGRES_TEST_HOST=127.0.0.1 POSTGRES_TEST_PORT=65431
unset POSTGRES_TEST_REQUIRED
```

## Credential and deployment

Accepted raw credentials are a PostgreSQL URL or keyword form:

```text
postgresql://user:password@host:5432/dbname?sslmode=require
host=db.example.com port=5432 dbname=mydb user=myuser password=secret sslmode=require
```

Required fields are host, database and user; port defaults to 5432 and `sslmode` to `prefer`.
Accepted modes are `disable`, `allow`, `prefer`, `require`, `verify-ca`, `verify-full`. For a private
CA, add `sslrootcert=<unpadded-base64url PEM bundle>` and use `verify-full`. Provision the whole raw
string as `MCP_UPSTREAM_CREDENTIAL[_FILE]` and the unrelated service bearer as
`MCP_ACCESS_TOKEN[_FILE]`.

```sh
docker build -f Dockerfile.connector --build-arg CONNECTOR=postgres -t mcp-postgres .
docker run --rm -p 127.0.0.1:8080:8080 \
  -e MCP_ACCESS_TOKEN -e MCP_UPSTREAM_CREDENTIAL \
  -e MCP_ALLOWED_HOSTS=localhost,127.0.0.1 mcp-postgres
```

Private database targets are allowed unless `MCP_ALLOW_PRIVATE_NETWORK_TARGETS=false`; link-local
and unspecified addresses remain blocked. Per-user credentials let each user choose a database
host, so constrain egress. Use a dedicated least-privilege database role.

Connections use `application_name=dxheroes-mcp-postgres`. Update monitoring filters and alerts
that group sessions by a previous client name. Direct import hosts must enforce the package's
`destructive: 'BLOCKED'` default when creating a new connection.

## MCP surface and permissions

- `postgres_query` runs SQL in a transaction that PostgreSQL itself marks read-only.
- `postgres_execute_sql` permits writes and DDL and is annotated destructive. An existing gateway
  builtin install starts with this tool blocked. A standalone server enforces only the supplied
  database role; a fresh remote install must explicitly configure gateway policy to block or
  approve the tool. Later migration of an existing builtin preserves its stored tool policy.

No resources or prompts are exposed. The read-only transaction is stronger than SQL text parsing,
but database privileges still control what can be read. Tool annotations and package metadata are
not standalone enforcement; see [Security](../../docs/security.md#upstream-requests).

## Limits and troubleshooting

Connection startup is bounded to 10 seconds. Statements get a 30-second server setting and a
32-second client deadline. Arbitrary SQL can change the server setting, and client timeout does not
send PostgreSQL CancelRequest, so timed-out SQL may continue at the database. Results default to
200 rows, permit at most 1,000, and share a 256,000-byte budget across every statement in one call.
Truncation is reported in the result envelope. `sslmode=prefer` verifies no certificate and can
fall back to plaintext only when the server reports no TLS support; use `verify-full` for identity.
