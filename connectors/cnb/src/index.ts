import type { McpPackage } from '@dxheroes/mcp-kit';
import { CnbServer } from './server.js';

export const mcpPackage: McpPackage = {
  metadata: {
    id: 'cnb',
    name: 'Czech National Bank',
    description: 'Read Czech National Bank daily rates and convert amounts to CZK.',
    version: '0.1.0',
    author: 'DX Heroes',
    license: 'MIT',
    requiresApiKey: false,
    docsUrl: 'https://api.cnb.cz/cnbapi/api-docs',
  },
  createServer: () => new CnbServer(),
  seed: {},
};
export default mcpPackage;
