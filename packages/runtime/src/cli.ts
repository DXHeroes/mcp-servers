import { Console } from 'node:console';
import type { McpPackage } from '@dxheroes/mcp-kit';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { createAdapter } from './adapter.js';
import { loadConfig, readSecret } from './config.js';
import type { ConnectorEndpoint } from './endpoints.js';
import { createConnectorHttpServer } from './http.js';

export async function runConnectorCli(
  pkg: McpPackage,
  args = process.argv.slice(2),
  endpoints?: readonly ConnectorEndpoint[],
): Promise<void> {
  // Connector diagnostics must never share stdout with JSON-RPC.
  globalThis.console = new Console(process.stderr, process.stderr);
  try {
    if (args.length !== 1 || !['--stdio', '--http'].includes(args[0]!))
      throw new Error('Usage: --stdio | --http');
    let close: () => Promise<void>;
    let transport: StdioServerTransport | undefined;
    if (args[0] === '--stdio') {
      if (endpoints) throw new Error('Service endpoints require HTTP mode');
      const secret = await readSecret(process.env, 'MCP_UPSTREAM_CREDENTIAL');
      const adapters = new Set<Promise<ReturnType<typeof createAdapter>>>();
      const connectors = new Set<ReturnType<McpPackage['createServer']>>();
      transport = new StdioServerTransport();
      const handle = serveStdio(
        async () => {
          const connector = pkg.createServer(
            secret ? { apiKey: secret, headerName: 'Authorization', headerValue: secret } : null,
          );
          connectors.add(connector);
          const adapter = connector.initialize().then(() => createAdapter(pkg, connector));
          adapters.add(adapter);
          return adapter;
        },
        { transport },
      );
      close = async () => {
        await handle.close();
        // A pipe paused inside the SDK's data handler can still keep Node alive.
        process.stdin.destroy();
        // The SDK can close the transport while the factory is still initializing.
        const ready = await Promise.allSettled(adapters);
        await Promise.all(ready.map((a) => a.status === 'fulfilled' && a.value.drainOperations()));
        const closed = await Promise.allSettled([...connectors].map(async (c) => c.close()));
        if (closed.some((result) => result.status === 'rejected')) throw new Error('Close failed');
      };
    } else {
      const config = await loadConfig();
      const runtime = createConnectorHttpServer(pkg, config, endpoints);
      await new Promise<void>((resolve, reject) => {
        runtime.server.once('error', reject);
        runtime.server.listen(config.port, config.host, resolve);
      });
      close = runtime.close;
    }
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      // Keep Node alive through cleanup even when EOF removed the last active handle.
      const deadline = setTimeout(() => process.exit(1), 10000);
      void close()
        .catch(() => {
          console.error('MCP runtime shutdown failed');
          process.exitCode = 1;
        })
        .finally(() => deadline.unref());
    };
    // Keep repeated signals behind the same shutdown deadline.
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    if (transport) {
      // The SDK also closes the wire on oversized input without waiting for EOF.
      const onclose = transport.onclose;
      transport.onclose = () => {
        try {
          onclose?.();
        } finally {
          stop();
        }
      };
    }
  } catch {
    console.error('MCP runtime startup failed; check explicit runtime configuration');
    process.exitCode = 1;
  }
}
