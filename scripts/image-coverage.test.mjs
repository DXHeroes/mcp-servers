import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyCoverage } from './image-coverage.mjs';

const routes = {
  'google/tasks/mcp': ['list'],
  'google/contacts/mcp': ['find'],
  'merk/mcp': ['lookup'],
};
function sample() {
  const images = { google: 'image-a', merk: 'image-b' };
  const inventory = { google: ['/tasks/mcp', '/contacts/mcp'], merk: ['/mcp'] };
  const checks = Object.entries(routes).flatMap(([route, names]) =>
    ['2025-11-25', '2026-07-28', ...(route === 'merk/mcp' ? ['stdio'] : [])].map((protocol) => ({
      route,
      names,
      protocol,
      image: images[route.split('/')[0]],
    })),
  );
  return structuredClone({ images, inventory, checks, expected: routes });
}
test('matches every exported service and both protocols against built images', () =>
  verifyCoverage(sample()));
for (const [reason, change] of Object.entries({
  'missing exported service': (s) => s.inventory.google.pop(),
  'missing expected service': (s) => delete s.expected['google/tasks/mcp'],
  'missing image': (s) => delete s.images.google,
  'wrong image': (s) => (s.checks[0].image = s.images.merk),
  'swapped tool at same count': (s) => (s.checks[0].names = ['find']),
  'empty list': (s) => {
    s.expected['google/tasks/mcp'].length = 0;
  },
  'empty inventory': (s) =>
    Object.assign(s, { expected: {}, checks: [], inventory: {}, images: {} }),
  'skipped protocol': (s) => s.checks.shift(),
  'skipped stdio': (s) => s.checks.pop(),
  'duplicate replacing skipped path': (s) => (s.checks[0] = s.checks[2]),
}))
  test(`rejects ${reason}`, () => {
    const s = sample();
    change(s);
    assert.throws(() => verifyCoverage(s), assert.AssertionError);
  });
