import {
  type ApiKeyConfig,
  McpServer,
  type McpTool,
  type ToolCallContext,
  withToolCallDeadline,
} from '@dxheroes/mcp-kit';
import { UpstreamCredentialInvalidError } from '@dxheroes/mcp-runtime';
import { z } from 'zod';
import { GoogleApiError, GoogleClient, GoogleResponseTooLargeError } from './client.js';

const webUrl = z
  .string()
  .max(4096)
  .pipe(z.url({ protocol: /^https?$/ }));
const siteUrl = z
  .union([
    webUrl,
    z
      .string()
      .max(265)
      .regex(/^sc-domain:[^\s/?#:@]+$/u),
  ])
  .describe('Exact domain or URL-prefix property identifier returned by list_properties.');
const sitesPath = 'webmasters/v3/sites';
const propertyPath = (site: string) => `${sitesPath}/${encodeURIComponent(site)}`;
const sitemapsPath = (site: string) => `${propertyPath(site)}/sitemaps`;
const sitemapPath = (site: string, feedpath: string) =>
  `${sitemapsPath(site)}/${encodeURIComponent(feedpath)}`;
const propertyInput = z.strictObject({ siteUrl });
const sitemapInput = z.strictObject({ siteUrl, feedpath: webUrl });
const filterDimension = z.enum([
  'query',
  'page',
  'country',
  'device',
  'searchAppearance',
  'brandedClassification',
]);
const groupDimension = z.enum([...filterDimension.options, 'date', 'hour']);
const searchType = z.enum([
  'web',
  'image',
  'video',
  'news',
  'discover',
  'googleNews',
  'webMultimodal',
]);
const filterGroup = z.strictObject({
  groupType: z.literal('and').optional(),
  filters: z
    .array(
      z.strictObject({
        dimension: filterDimension,
        operator: z
          .enum([
            'equals',
            'notEquals',
            'contains',
            'notContains',
            'includingRegex',
            'excludingRegex',
          ])
          .optional(),
        expression: z.string().max(4096),
      }),
    )
    .optional(),
  filterLists: z
    .array(
      z.strictObject({
        dimension: z.enum(['country', 'device']),
        expressions: z.array(z.string()).max(1000),
      }),
    )
    .optional(),
});
const report = z
  .strictObject({
    siteUrl,
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    dimensions: z
      .array(groupDimension)
      .refine((values) => new Set(values).size === values.length, 'Dimensions must be unique.')
      .optional(),
    type: searchType.optional(),
    searchType: searchType.optional().describe('Deprecated Google alias for type.'),
    dimensionFilterGroups: z.array(filterGroup).optional(),
    aggregationType: z.enum(['auto', 'byPage', 'byProperty', 'byNewsShowcasePanel']).optional(),
    dataState: z
      .string()
      .regex(/^(?:[Aa][Ll][Ll]|[Ff][Ii][Nn][Aa][Ll]|[Hh][Oo][Uu][Rr][Ll][Yy]_[Aa][Ll][Ll])$/)
      .optional()
      .describe('final, all or hourly_all (case insensitive).'),
    rowLimit: z.number().int().min(1).max(25000).default(10),
    startRow: z.int32().nonnegative().optional(),
  })
  .refine(
    ({ startDate, endDate }) => startDate <= endDate,
    'Start date must precede or equal end date.',
  );

function failure(code: string, status?: number, retryAfterMs?: number) {
  const error = { code, status, retryAfterMs };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error }) }],
    structuredContent: { error },
  };
}

function operation<Schema extends z.ZodType>(
  name: string,
  description: string,
  schema: Schema,
  request: (client: GoogleClient, args: z.output<Schema>) => Promise<Record<string, unknown>>,
  access: 'read' | 'write' | 'delete' = 'read',
) {
  return {
    tool: {
      name,
      description,
      inputSchema: z.toJSONSchema(schema, { io: 'input' }) as McpTool['inputSchema'],
      annotations: {
        readOnlyHint: access === 'read',
        destructiveHint: access === 'delete',
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async call(client: GoogleClient, input: unknown) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) return failure('INVALID_ARGUMENTS');
      const result = await request(client, parsed.data);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
      };
    },
  };
}

const operations = [
  operation(
    'search_console_list_properties',
    'List properties and permission levels for the connected account.',
    z.strictObject({}),
    (client) => client.request('GET', sitesPath, {}),
  ),
  operation(
    'search_console_get_property',
    'Read the connected account’s permission level for one property.',
    propertyInput,
    (client, args) => client.request('GET', propertyPath(args.siteUrl), {}),
  ),
  operation(
    'search_console_add_property',
    'Add a property to the connected account.',
    propertyInput,
    (client, { siteUrl }) => client.request('PUT', propertyPath(siteUrl), {}),
    'write',
  ),
  operation(
    'search_console_delete_property',
    'Remove a property from the connected account.',
    propertyInput,
    (client, { siteUrl }) => client.request('DELETE', propertyPath(siteUrl), {}),
    'delete',
  ),
  operation(
    'search_console_list_sitemaps',
    'List sitemaps for a property, optionally limited to one sitemap index.',
    z.strictObject({ siteUrl, sitemapIndex: webUrl.optional() }),
    (client, { siteUrl, sitemapIndex }) =>
      client.request('GET', sitemapsPath(siteUrl), { sitemapIndex }),
  ),
  operation(
    'search_console_get_sitemap',
    'Read details of a submitted sitemap.',
    sitemapInput,
    (client, { siteUrl, feedpath }) => client.request('GET', sitemapPath(siteUrl, feedpath), {}),
  ),
  operation(
    'search_console_submit_sitemap',
    'Submit a sitemap for a property.',
    sitemapInput,
    (client, { siteUrl, feedpath }) => client.request('PUT', sitemapPath(siteUrl, feedpath), {}),
    'write',
  ),
  operation(
    'search_console_delete_sitemap',
    'Remove a sitemap submission from a property.',
    sitemapInput,
    (client, { siteUrl, feedpath }) => client.request('DELETE', sitemapPath(siteUrl, feedpath), {}),
    'delete',
  ),
  operation(
    'search_console_query_analytics',
    'Query one Search Analytics report for inclusive Pacific dates. Use startRow to paginate 1–25,000 rows per request (default 10).',
    report,
    (client, { siteUrl, ...body }) =>
      client.request('POST', `${propertyPath(siteUrl)}/searchAnalytics/query`, {}, body),
  ),
  operation(
    'search_console_inspect_url',
    'Read the Google index status of one URL under this property.',
    z.strictObject({ siteUrl, inspectionUrl: webUrl, languageCode: z.string().min(1).optional() }),
    (client, body) => client.request('POST', 'v1/urlInspection/index:inspect', {}, body),
  ),
];

// A token alone grants only read access, including a token with incidental provider scopes.
const readOperations = operations.filter(({ tool }) => tool.annotations.readOnlyHint);

export class GoogleSearchConsoleServer extends McpServer {
  private readonly allowedOperations: typeof operations;
  private readonly client: GoogleClient | null;
  constructor(credential: ApiKeyConfig | null) {
    super();
    this.allowedOperations = credential?.searchConsoleManagement ? operations : readOperations;
    this.client = credential?.apiKey ? new GoogleClient(credential.apiKey, 'searchConsole') : null;
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {}
  async listResources() {
    return [];
  }
  async readResource(): Promise<unknown> {
    throw new Error('Resource not found');
  }
  async listTools(): Promise<McpTool[]> {
    return this.allowedOperations.map(({ tool }) => tool);
  }
  async callTool(name: string, input: unknown, context?: ToolCallContext) {
    const operation = this.allowedOperations.find(({ tool }) => tool.name === name);
    if (!operation) return failure('UNKNOWN_TOOL');
    const client = this.client;
    if (!client) throw new UpstreamCredentialInvalidError();
    try {
      return await withToolCallDeadline(20_000, () => operation.call(client, input ?? {}), context);
    } catch (error) {
      if (error instanceof UpstreamCredentialInvalidError) throw error;
      if (error instanceof GoogleApiError) {
        return failure(
          error.status === 429 || error.quotaExceeded
            ? 'RATE_LIMITED'
            : error.status === 403
              ? 'PERMISSION_DENIED'
              : 'PROVIDER_ERROR',
          error.status,
          error.retryAfterMs,
        );
      }
      if (error instanceof GoogleResponseTooLargeError) return failure('RESPONSE_TOO_LARGE');
      return failure('UPSTREAM_UNAVAILABLE');
    }
  }
}
