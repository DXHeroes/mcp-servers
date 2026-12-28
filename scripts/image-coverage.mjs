import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connectorIds } from './connector-inventory.mjs';

// Keep transport expectations independent of the endpoint exports being checked.
const oauth = new Set(['google', 'outlook', 'slack', 'microsoft-teams']);
const expected = JSON.parse(
  await readFile(new URL('../fixtures/image-tools.json', import.meta.url), 'utf8'),
);

function verifyInventory(inventory, fixture) {
  const routes = [];
  for (const [id, paths] of Object.entries(inventory)) {
    assert.ok(paths.length, id);
    if (!oauth.has(id)) assert.deepEqual(paths, ['/mcp']);
    for (const path of paths) routes.push(id + path);
  }
  assert.ok(routes.length);
  assert.deepEqual(routes.sort(), Object.keys(fixture).sort());
  for (const names of Object.values(fixture)) {
    assert.ok(names.length && names.every((name) => typeof name === 'string' && name.length));
    assert.deepEqual(names, [...new Set(names)].sort());
  }
}

// Compare what the clients completed with what reached the HTTPS fixture.
// The two Fio cooldown errors must never reach it, even as duplicate requests.
function verifyFinance(images, finance, events) {
  const required = {};
  for (const [id, legacy, modern, stdio] of [
    ['fio', 4, 6, 2],
    ['cnb', 6, 7, 6],
    ['vies', 8, 9, 8],
  ]) {
    assert.ok(images[id], id);
    required[id] = {
      http: images[id],
      stdio: images[id],
      calls: { '2025-11-25': legacy, '2026-07-28': modern, stdio },
    };
  }
  assert.deepEqual(finance, required);
  const expectedEvents = [
    'ready',
    'fio-period',
    'fio-statement',
    'fio-personal',
    'fio-redirect',
    'fio-strong-auth',
    'fio-limit',
    'fio-oversize',
    'fio-duplicate-period',
    'fio-duplicate-statement',
    ...['fio', 'cnb', 'vies'].flatMap((id) => [`${id}-stall`, `${id}-closed`]),
  ];
  for (const [id, cases] of [
    ['cnb', ['03', '04', '05', '05', '07', '08']],
    ['vies', ['100', '200', '301', '600', '00111', '00112', '00113', '998']],
  ]) {
    for (const key of cases) expectedEvents.push(...Array(3).fill(`${id}-${key}`));
  }
  assert.ok(Array.isArray(events));
  assert.deepEqual(events.toSorted(), expectedEvents.sort());
}

export function verifyCoverage({ inventory, images, checks, finance, events }, fixture = expected) {
  verifyInventory(inventory, fixture);
  assert.deepEqual(Object.keys(images).sort(), Object.keys(inventory).sort());
  assert.equal(new Set(Object.values(images)).size, Object.keys(images).length);
  const required = [];
  for (const [route, names] of Object.entries(fixture)) {
    const id = route.split('/')[0];
    const image = images[id];
    assert.ok(image, id);
    const protocols = ['2025-11-25', '2026-07-28'];
    if (!oauth.has(id)) protocols.push('stdio');
    for (const protocol of protocols) required.push({ route, names, protocol, image });
  }
  const key = ({ route, protocol }) => `${route}:${protocol}`;
  const compare = (a, b) => key(a).localeCompare(key(b));
  assert.deepEqual(checks.toSorted(compare), required.sort(compare));
  verifyFinance(images, finance, events);
}

async function inventory() {
  const { connectorEndpoints } = await import('../packages/runtime/dist/index.js');
  const result = {};
  for (const id of await connectorIds()) {
    const { mcpPackage, endpoints } = await import(`../connectors/${id}/dist/index.js`);
    const routes = connectorEndpoints(mcpPackage, endpoints);
    for (const endpoint of routes.values())
      assert.equal(endpoint.auth === 'oauth', oauth.has(id), id);
    result[id] = [...routes.keys()];
  }
  verifyInventory(result, expected);
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = await inventory();
  if (process.argv[2])
    verifyCoverage({ ...JSON.parse(await readFile(process.argv[2], 'utf8')), inventory: paths });
  else console.log(JSON.stringify({ paths, oauth: [...oauth] }));
}
