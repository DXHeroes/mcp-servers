import type { McpPackage } from '@dxheroes/mcp-kit';
import { ViesServer } from './server.js';

export const mcpPackage: McpPackage = {
  metadata: {
    id: 'vies',
    name: 'VIES',
    description: "Check a VAT number with the European Commission's VIES service.",
    version: '0.1.0',
    author: 'DX Heroes',
    license: 'MIT',
    requiresApiKey: false,
    docsUrl: 'https://ec.europa.eu/assets/taxud/vow-information/swagger_publicVAT.yaml',
  },
  createServer: () => new ViesServer(),
  seed: {},
};
export default mcpPackage;
