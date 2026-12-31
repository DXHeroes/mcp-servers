import { setMaxListeners } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { McpPackage } from '@dxheroes/mcp-kit';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createAdapter } from './adapter.js';
import { authenticate, HttpFailure, resolveCredential } from './auth.js';
import type { RuntimeConfig } from './config.js';
import { type ConnectorEndpoint, connectorEndpoints } from './endpoints.js';
import { bindGooglePrincipalRoutes, loadGooglePrincipalPin } from './google-principal-registry.js';
import { requestDeadline } from './lifecycle.js';

export function safeFailure(res: ServerResponse, status: number, code: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}),
  });
  res.end(JSON.stringify({ error: code }));
}
export async function readBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
    throw new HttpFailure(415, 'json_required');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > maxBytes) throw new HttpFailure(413, 'body_too_large');
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpFailure(400, 'invalid_json');
  }
}
export function createConnectorHttpServer(
  pkg: McpPackage,
  config: RuntimeConfig,
  endpoints?: readonly ConnectorEndpoint[],
) {
  const routes = connectorEndpoints(pkg, endpoints);
  const binding = bindGooglePrincipalRoutes(config.googlePrincipalBinding, routes);
  if (binding && config.localTestMode && !['127.0.0.1', '::1'].includes(config.host))
    throw new Error('Local test mode requires a loopback listener');
  const pending = new Set<Promise<void>>();
  const shutdown = new AbortController();
  setMaxListeners(256, shutdown.signal);
  const server = createServer({ maxHeaderSize: 65536, requestTimeout: 30000 }, (req, res) => {
    if (shutdown.signal.aborted) {
      res.destroy();
      return;
    }
    const task = (async () => {
      let dispose: (() => Promise<void>) | undefined;
      let drain: (() => Promise<void>) | undefined;
      let handler: ReturnType<typeof createMcpHandler> | undefined;
      let dispatch: Promise<Response> | undefined;
      const cancel = () => res.destroy();
      let backstop: NodeJS.Timeout | undefined;
      const deadline = requestDeadline(config.totalTimeoutMs, () => {
        // Give the SDK one second to flush either timeout, even on an open SSE stream.
        if (!res.destroyed) backstop ??= setTimeout(cancel, 1000);
      });
      const setupTimeout = new Promise<Response>((resolve) => {
        deadline.signal.addEventListener(
          'abort',
          () => {
            if (!handler && !res.destroyed) {
              res.shouldKeepAlive = false;
              // An incomplete request's async iterator can survive the response.
              res.once('finish', () => req.destroy());
              safeFailure(res, 504, 'request_deadline_exceeded');
            } else if (!drain) {
              resolve(
                Response.json(
                  { error: 'request_deadline_exceeded' },
                  {
                    status: 504,
                    headers: { 'cache-control': 'no-store' },
                  },
                ),
              );
            }
          },
          { once: true },
        );
      });
      function checkDeadline() {
        deadline.check();
        deadline.signal.throwIfAborted();
      }
      shutdown.signal.addEventListener('abort', cancel, { once: true });
      try {
        if (req.url === '/health' && req.method === 'GET') {
          res.end('{"status":"ready"}');
          return;
        }
        const endpoint = routes.get(req.url ?? '');
        if (!endpoint) throw new HttpFailure(404, 'not_found');
        authenticate(req, config);
        if (pending.size >= 128) throw new HttpFailure(503, 'capacity_reached');
        const pin = await loadGooglePrincipalPin(binding, endpoint.path, config.localTestMode);
        checkDeadline();
        const credential = resolveCredential(
          req,
          config,
          endpoint.auth,
          endpoint.providerExtraFields,
          pin,
          endpoint.searchConsoleManagement &&
            config.accessToken &&
            config.searchConsoleTrust &&
            new URL(config.searchConsoleTrust.audience).pathname.endsWith(endpoint.path)
            ? config.searchConsoleTrust
            : undefined,
        );
        if (req.method !== 'POST') throw new HttpFailure(405, 'method_not_allowed');
        const body = await readBody(req, config.maxBodyBytes);
        checkDeadline();
        handler = createMcpHandler(
          async ({ requestInfo }) => {
            const checkConnection = () => {
              checkDeadline();
              if (res.destroyed || shutdown.signal.aborted || requestInfo?.signal.aborted)
                throw new HttpFailure(499, 'request_cancelled');
            };
            checkConnection();
            const connector = endpoint.package.createServer(credential);
            let closed = false;
            dispose = async () => {
              if (!closed) {
                closed = true;
                await connector.close();
              }
            };
            await connector.initialize();
            // Legacy MCP installs its disconnect listener only after the factory resolves.
            checkConnection();
            const adapter = createAdapter(endpoint.package, connector, config, deadline);
            drain = adapter.drainOperations;
            return adapter;
          },
          { legacy: 'stateless', responseMode: 'auto' },
        );
        // Before dispatch there is no MCP handler to report a timeout. Keep the factory
        // alive for cleanup, but let the HTTP client receive the failure immediately.
        const send = handler.fetch;
        await toNodeHandler({
          fetch(...args) {
            dispatch = send(...args);
            return Promise.race([dispatch, setupTimeout]);
          },
        })(req, res, body);
      } catch (error) {
        if (res.destroyed || res.writableEnded) return;
        safeFailure(
          res,
          error instanceof HttpFailure ? error.status : 500,
          error instanceof HttpFailure ? error.code : 'request_failed',
        );
      } finally {
        deadline.dispose();
        clearTimeout(backstop);
        shutdown.signal.removeEventListener('abort', cancel);
        try {
          await dispatch?.catch(() => {});
          await handler?.close();
        } finally {
          try {
            await drain?.();
          } finally {
            await dispose?.();
          }
        }
      }
    })();
    pending.add(task);
    void task
      .finally(() => pending.delete(task))
      .catch(() => {
        /* no secret-bearing diagnostics */
      });
  });
  let closing: Promise<void> | undefined;
  async function stop() {
    shutdown.abort();
    const stopped = new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    server.closeAllConnections();
    // Take the snapshot before awaiting server.close(): a failed cleanup can
    // otherwise leave the pending set before the last socket closes.
    const results = await Promise.allSettled([stopped, ...pending]);
    if (results.some((result) => result.status === 'rejected'))
      throw new Error('MCP runtime shutdown failed');
  }
  return { server, close: () => (closing ??= stop()) };
}
