import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { createConnectorHttpServer, loadConfig } from '@dxheroes/mcp-runtime';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, expect, it, vi } from 'vitest';
import { endpoints, mcpPackage } from '../src/index.js';

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '203.0.113.10', family: 4 }],
}));
afterEach(() => vi.unstubAllGlobals());

const sites = ['sc-domain:personal.example', 'https://work.example/blog/'] as const;
const inspectionUrls = ['https://personal.example/page', `${sites[1]}page`] as const;
const dates = { startDate: '2026-10-01', endDate: '2026-10-31' };
const tools = {
  list: 'search_console_list_properties',
  get: 'search_console_get_property',
  listSitemaps: 'search_console_list_sitemaps',
  getSitemap: 'search_console_get_sitemap',
  query: 'search_console_query_analytics',
  inspect: 'search_console_inspect_url',
};

const fullReport = {
  startDate: '2026-01-01',
  endDate: dates.endDate,
  dimensions: ['brandedClassification', 'hour'],
  rowLimit: 25000,
  startRow: 25000,
  dataState: 'hourly_all',
  aggregationType: 'byPage',
  type: 'webMultimodal',
  dimensionFilterGroups: [
    {
      groupType: 'and',
      filters: [{ dimension: 'page', operator: 'includingRegex', expression: '/blog/' }],
      filterLists: [{ dimension: 'device', expressions: ['MOBILE', 'TABLET'] }],
    },
  ],
};
const sitemapIndex = 'https://cdn.example/site index.xml?lang=cs&v=1';
const feedpath = 'https://cdn.example/sitemap.xml?part=2&lang=cs';
const fullResult = {
  rows: [
    {
      keys: ['BRANDED', '2026-10-30T01:00:00-07:00'],
      clicks: 0,
      impressions: 17,
      ctr: 0,
      position: 5,
    },
  ],
  metadata: { first_incomplete_date: '2026-10-30' },
};

for (const era of ['auto', 'legacy'] as const) {
  it(`${era}: isolates concurrent accounts, bounds reports and reconnects the same property`, async () => {
    const nativeFetch = globalThis.fetch;
    let providerCalls = 0;
    let revoked = false;
    const writes: string[] = [];
    const tokens = ['personal', 'workspace', 'renewed-personal'];
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === '127.0.0.1') return nativeFetch(input, init);
      providerCalls++;
      expect(url.origin).toBe('https://searchconsole.googleapis.com');
      const headers = new Headers(init?.headers);
      expect(headers.has('x-mcp-upstream-credential')).toBe(false);
      const token = headers.get('authorization')?.replace(/^Bearer /, '');
      expect(tokens).toContain(token);
      if (token === 'personal' && revoked) return new Response(null, { status: 401 });
      const account = token === 'workspace' ? 1 : 0;
      const siteUrl = sites[account];
      const property = { siteUrl, permissionLevel: 'siteFullUser' };
      const propertyPath = `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`;
      if (init?.method === 'PUT' || init?.method === 'DELETE') {
        expect(token).toBe('renewed-personal');
        writes.push(`${init.method} ${url.pathname}`);
        return new Response(null, { status: 204 });
      }
      if (init?.method === 'GET' && url.pathname === '/webmasters/v3/sites')
        return Response.json({ siteEntry: [property] });
      if (init?.method === 'GET' && url.pathname === propertyPath) return Response.json(property);
      if (init?.method === 'GET' && url.pathname === `${propertyPath}/sitemaps`) {
        expect([...url.searchParams]).toEqual([['sitemapIndex', sitemapIndex]]);
        return Response.json({ sitemap: [{ path: feedpath }] });
      }
      if (
        init?.method === 'GET' &&
        url.pathname === `${propertyPath}/sitemaps/${encodeURIComponent(feedpath)}`
      )
        return Response.json({ path: feedpath, contents: [{ type: 'web', submitted: '14' }] });
      if (init?.method === 'POST' && url.pathname === `${propertyPath}/searchAnalytics/query`) {
        const args = JSON.parse(String(init.body));
        if (args.startRow === 25000) {
          expect(args).toEqual(fullReport);
          return Response.json(fullResult);
        }
        if (args.rowLimit === 1) {
          expect(args.searchType).toBe('web');
          return Response.json({ rows: [] });
        }
        expect(args).toEqual({ ...dates, dimensions: ['date'], rowLimit: 10 });
        return Response.json({ rows: [{ keys: [dates.startDate], clicks: account + 1 }] });
      }
      if (init?.method === 'POST' && url.pathname === '/v1/urlInspection/index:inspect') {
        const args = JSON.parse(String(init.body));
        if (args.siteUrl !== siteUrl) return new Response(null, { status: 403 });
        if (args.languageCode === 'cs-CZ') {
          expect(args).toEqual({
            siteUrl,
            inspectionUrl: inspectionUrls[account],
            languageCode: 'cs-CZ',
          });
          return Response.json({ inspectionResult: { verdict: 'PASS' } });
        }
        if (args.inspectionUrl.endsWith('/quota'))
          return Response.json(
            {
              error: { errors: [{ reason: 'quotaExceeded' }], message: 'private-provider-details' },
            },
            { status: 403 },
          );
        if (args.inspectionUrl.endsWith('/oversized'))
          return Response.json({ data: 'x'.repeat(2 * 1024 * 1024) });
        if (args.inspectionUrl.endsWith('/throttled'))
          return new Response(null, {
            status: 429,
            headers: { 'retry-after': '120' },
          });
        expect(args).toEqual({
          siteUrl,
          inspectionUrl: inspectionUrls[account],
        });
        return Response.json({
          inspectionResult: {
            indexStatusResult: { verdict: 'PASS', googleCanonical: args.inspectionUrl },
          },
        });
      }
      return Response.json(
        {
          error: {
            errors: [{ reason: 'insufficientPermissions' }],
            message: 'private-provider-details',
          },
        },
        { status: 403 },
      );
    });

    const signer = generateKeyPairSync('ed25519');
    const spki = signer.publicKey.export({ type: 'spki', format: 'der' });
    const trust = {
      publicKey: spki.toString('base64'),
      keyId: createHash('sha256').update(spki).digest('hex'),
      audience: 'https://connector.example/search-console/mcp',
      producer: 'https://gateway.example',
      serverIds: ['selected'],
    };
    const env = { MCP_ACCESS_TOKEN: 'connector-service', MCP_ALLOWED_HOSTS: '127.0.0.1' };
    const legacy = await loadConfig(env);
    expect(legacy.searchConsoleTrust).toBeUndefined();
    await expect(
      loadConfig({
        ...env,
        MCP_SEARCH_CONSOLE_TRUST: JSON.stringify({ ...trust, keyId: '0'.repeat(64) }),
      }),
    ).rejects.toThrow('Invalid Search Console trust');
    const trusted = await loadConfig({ ...env, MCP_SEARCH_CONSOLE_TRUST: JSON.stringify(trust) });
    const runtimeConfig = {
      host: '127.0.0.1',
      port: 0,
      allowedHosts: ['127.0.0.1'],
      allowedOrigins: [],
      accessToken: 'connector-service',

      localTestMode: false,
      maxBodyBytes: 4096,
      totalTimeoutMs: 3000,
      idleTimeoutMs: 1000,
    };
    const runtime = createConnectorHttpServer(
      mcpPackage,
      { ...runtimeConfig, searchConsoleTrust: trusted.searchConsoleTrust },
      endpoints,
    );
    const readOnlyRuntime = createConnectorHttpServer(mcpPackage, runtimeConfig, endpoints);
    await new Promise<void>((resolve) => readOnlyRuntime.server.listen(0, '127.0.0.1', resolve));
    await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const clients: Client[] = [];
    async function connect(token: string, managementContext?: string, target = runtime) {
      const client = new Client(
        { name: 'search-console-test', version: '1' },
        era === 'auto' ? { versionNegotiation: { mode: 'auto' } } : {},
      );
      clients.push(client);
      const { port } = target.server.address() as { port: number };
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/search-console/mcp`), {
          requestInit: {
            headers: {
              Authorization: 'Bearer connector-service',
              ...(managementContext ? { 'X-MCP-Upstream-Context': managementContext } : {}),
              'X-MCP-Credential-Mode': 'per_user',
              'X-MCP-Upstream-Credential': Buffer.from(token).toString('base64url'),
            },
          },
        }),
      );
      return client;
    }
    try {
      async function check(client: Client, account: 0 | 1) {
        const siteUrl = sites[account];
        const own = { siteUrl };
        const otherAccount = account === 0 ? 1 : 0;
        const foreign = { siteUrl: sites[otherAccount] };
        const inspectionUrl = inspectionUrls[account];
        const advertised = (await client.listTools()).tools;
        expect(advertised.map((tool) => tool.name).sort()).toEqual(Object.values(tools).sort());
        expect(advertised.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
        const call = (name: string, args: Record<string, unknown>) =>
          client.callTool({ name, arguments: args });
        expect(await call(tools.list, {})).toMatchObject({
          structuredContent: { siteEntry: [own] },
        });
        expect(await call(tools.get, own)).toMatchObject({
          structuredContent: { ...own, permissionLevel: 'siteFullUser' },
        });
        expect(await call(tools.query, { ...own, ...dates, dimensions: ['date'] })).toMatchObject({
          structuredContent: { rows: [{ clicks: account + 1 }] },
        });
        expect(await call(tools.inspect, { ...own, inspectionUrl })).toMatchObject({
          structuredContent: {
            inspectionResult: {
              indexStatusResult: { verdict: 'PASS', googleCanonical: inspectionUrl },
            },
          },
        });
        expect((await call(tools.query, { ...own, ...fullReport })).structuredContent).toEqual(
          fullResult,
        );
        expect(
          (await call(tools.query, { ...own, ...dates, rowLimit: 1, searchType: 'web' }))
            .structuredContent,
        ).toEqual({ rows: [] });
        expect(
          (await call(tools.listSitemaps, { ...own, sitemapIndex })).structuredContent,
        ).toEqual({ sitemap: [{ path: feedpath }] });
        expect((await call(tools.getSitemap, { ...own, feedpath })).structuredContent).toEqual({
          path: feedpath,
          contents: [{ type: 'web', submitted: '14' }],
        });
        expect(
          (await call(tools.inspect, { ...own, inspectionUrl, languageCode: 'cs-CZ' }))
            .structuredContent,
        ).toEqual({ inspectionResult: { verdict: 'PASS' } });
        expect(
          await call(tools.inspect, { ...own, inspectionUrl: `${inspectionUrl}/oversized` }),
        ).toMatchObject({
          isError: true,
          structuredContent: { error: { code: 'RESPONSE_TOO_LARGE' } },
        });
        const quota = await call(tools.inspect, {
          ...own,
          inspectionUrl: `${inspectionUrl}/quota`,
        });
        expect(quota).toMatchObject({
          isError: true,
          structuredContent: { error: { code: 'RATE_LIMITED', status: 403 } },
        });
        expect(JSON.stringify(quota)).not.toContain('private-provider-details');
        for (const [name, args] of [
          [tools.get, foreign],
          [tools.query, { ...foreign, ...dates }],
          [tools.inspect, { ...foreign, inspectionUrl: inspectionUrls[otherAccount] }],
        ] as const) {
          const denied = await call(name, args);
          expect(denied).toMatchObject({
            isError: true,
            structuredContent: { error: { code: 'PERMISSION_DENIED', status: 403 } },
          });
          expect(JSON.stringify(denied)).not.toContain('private-provider-details');
        }
      }
      const [personal, work] = await Promise.all([connect('personal'), connect('workspace')]);
      await Promise.all([check(personal, 0), check(work, 1)]);
      const count = providerCalls;
      for (const invalid of [
        { rowLimit: 25001 },
        { rowLimit: 0 },
        { endDate: '2026-09-30' },
        { startDate: '2026-09-31' },
        { dimensions: ['date', 'date'] },
        { startRow: -1 },
        { siteUrl: '..' },
      ]) {
        const result = await personal.callTool({
          name: tools.query,
          arguments: { siteUrl: sites[0], ...dates, ...invalid },
        });
        expect(result.isError).toBe(true);
      }
      expect(providerCalls).toBe(count);
      expect(
        await work.callTool({
          name: tools.inspect,
          arguments: { siteUrl: sites[1], inspectionUrl: `${sites[1]}throttled` },
        }),
      ).toMatchObject({
        isError: true,
        structuredContent: { error: { code: 'RATE_LIMITED', status: 429, retryAfterMs: 120000 } },
      });
      revoked = true;
      await expect(personal.callTool({ name: tools.list, arguments: {} })).rejects.toMatchObject({
        code: -32050,
        data: { 'io.dxheroes.connector/error': { reason: 'upstream_credential_invalid' } },
      });
      const renewed = await connect('renewed-personal');
      await check(renewed, 0);
      const token = 'renewed-personal';
      const proof = createHmac('sha256', 'connector-service')
        .update('search-console-management-v1\0')
        .update(token)
        .digest('base64url');
      const bearerOnly = Buffer.from(
        JSON.stringify({ version: 3, searchConsoleManagement: proof }),
      ).toString('base64url');
      await expect(connect(token, bearerOnly)).rejects.toThrow();
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        version: 3,
        producer: trust.producer,
        audience: trust.audience,
        serverId: 'selected',
        credentialId: 'personal-grant',
        accessTokenSha256: createHash('sha256').update(token).digest('hex'),
        issuedAt: now,
        expiresAt: now + 60,
      };
      const envelope = (changes = {}, key = signer.privateKey) => {
        const payload = Buffer.from(JSON.stringify({ ...claims, ...changes })).toString(
          'base64url',
        );
        const signature = sign(
          null,
          Buffer.from(`dxh-gateway/search-console-management/v3\0${payload}`),
          key,
        ).toString('base64url');
        return Buffer.from(
          JSON.stringify({ version: 3, keyId: trust.keyId, payload, signature }),
        ).toString('base64url');
      };
      for (const altered of [
        { producer: 'https://elsewhere.example' },
        { audience: 'https://other.example/search-console/mcp' },
        { serverId: 'another-server' },
        { issuedAt: now - 60, expiresAt: now },
        { expiresAt: now + 120 },
      ]) {
        await expect(connect(token, envelope(altered))).rejects.toThrow();
      }
      await expect(
        connect(token, envelope({}, generateKeyPairSync('ed25519').privateKey)),
      ).rejects.toThrow();
      const context = envelope();
      const oldConfigReader = await connect(token, undefined, readOnlyRuntime);
      expect((await oldConfigReader.listTools()).tools).toHaveLength(6);
      await expect(connect(token, context, readOnlyRuntime)).rejects.toThrow();
      const manager = await connect(token, context);
      const mutations = [
        ['search_console_add_property', 'PUT', false],
        ['search_console_delete_property', 'DELETE', true],
        ['search_console_submit_sitemap', 'PUT', false],
        ['search_console_delete_sitemap', 'DELETE', true],
      ] as const;
      const advertised = (await manager.listTools()).tools;
      for (const [name, method, destructive] of mutations) {
        expect(advertised.find((tool) => tool.name === name)?.annotations).toMatchObject({
          readOnlyHint: false,
          destructiveHint: destructive,
        });
        const sitemap = name.endsWith('sitemap');
        const args = { siteUrl: sites[0], ...(sitemap ? { feedpath } : {}) };
        expect((await renewed.callTool({ name, arguments: args })).isError).toBe(true);
        expect((await manager.callTool({ name, arguments: args })).isError).not.toBe(true);
        expect(writes.at(-1)).toBe(
          `${method} /webmasters/v3/sites/${encodeURIComponent(sites[0])}${sitemap ? `/sitemaps/${encodeURIComponent(feedpath)}` : ''}`,
        );
      }
      expect(writes).toHaveLength(4);
      await expect(connect('workspace', context)).rejects.toThrow();
      expect(await work.callTool({ name: tools.list, arguments: {} })).toMatchObject({
        structuredContent: { siteEntry: [{ siteUrl: sites[1] }] },
      });
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      await Promise.all([runtime.close(), readOnlyRuntime.close()]);
    }
  });
}
