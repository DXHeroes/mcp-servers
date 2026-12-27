import type { McpPackage } from '@dxheroes/mcp-kit';
import { FioServer } from './server.js';
export const mcpPackage: McpPackage = {
  metadata: {
    id: 'fio',
    name: 'Fio banka',
    description: 'Read balances and transactions by date range or statement number.',
    version: '0.1.0',
    author: 'DX Heroes',
    license: 'MIT',
    requiresApiKey: true,
    credentialLabel: 'Fio read-only token',
    apiKeyHint: 'Use a 64-character read-only token from Fio internet banking.',
    docsUrl: 'https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf',
  },
  createServer: (config) => new FioServer(config?.apiKey),
  seed: {},
};
export default mcpPackage;
