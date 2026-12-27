import { afterEach, expect, it, vi } from 'vitest';
import { JusticeScraper } from '../src/clients/justice-scraper.js';

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

function register(html: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => new Response(url.includes('?ico=') ? 'subjektId=42' : html)),
  );
  return new JusticeScraper();
}

it('decodes entities in company extracts', async () => {
  const scraper = register(`<div class="aunp-udajPanel">
    <div class="div-cell w45mm"><div class="vr-hlavicka">Obchodní firma:</div></div>
    <span class="preformatted">A &amp; B &#x10C;</span></div>`);
  expect(await scraper.getCompanyExtract('12345678')).toMatchObject({ name: 'A & B Č' });
});

it('reads document rows without an explicit tbody', async () => {
  const scraper = register(`<table class="list"><tr>
    <td><a>B&nbsp;12</a></td><td>A &amp; B</td><td>2024</td><td></td><td></td>
  </tr></table>`);
  expect(await scraper.getDocumentList('12345678')).toMatchObject([
    { code: 'B 12', type: 'A & B', dateCreated: '2024', dateReceived: null },
  ]);
});

it.each(['getCompanyExtract', 'getDocumentList', 'searchByPerson'] as const)(
  '%s limits parsed depth to 256',
  async (method) => {
    // The parser adds html (depth 0) and body (depth 1).
    await expect(register('<div>'.repeat(255))[method]('12345678')).resolves.toBeDefined();
    await expect(register('<div>'.repeat(256))[method]('12345678')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      source: 'justice.cz',
      message: expect.stringContaining('256'),
    });
  },
);
