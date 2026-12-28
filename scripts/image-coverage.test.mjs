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
  return addFinance(structuredClone({ images, inventory, checks, expected: routes }));
}
test('matches every exported service and both protocols against built images', () => {
  const run = sample();
  verifyCoverage(run, run.expected);
});
test('a receipt cannot supply its own list of expected tools', () => {
  assert.throws(() => verifyCoverage(sample()), assert.AssertionError);
});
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
    assert.throws(() => verifyCoverage(s, s.expected), assert.AssertionError);
  });

function addFinance(run) {
  run.finance = {};
  for (const [id, legacy, modern, stdio] of [
    ['fio', 4, 6, 2],
    ['cnb', 6, 7, 6],
    ['vies', 8, 9, 8],
  ]) {
    const image = `image-${id}`;
    const route = `${id}/mcp`;
    const names = [`${id}_read`];
    run.images[id] = image;
    run.inventory[id] = ['/mcp'];
    run.expected[route] = names;
    const calls = { '2025-11-25': legacy, '2026-07-28': modern, stdio };
    for (const protocol of Object.keys(calls)) run.checks.push({ route, protocol, names, image });
    run.finance[id] = { http: image, stdio: image, calls };
  }
  run.events = [
    'ready',
    'fio-period',
    'fio-personal',
    'fio-redirect',
    'fio-strong-auth',
    'fio-limit',
    'fio-oversize',
    'fio-statement',
    'fio-duplicate-period',
    'fio-duplicate-statement',
    'fio-stall',
    'fio-closed',
    'cnb-stall',
    'cnb-closed',
    'vies-stall',
    'vies-closed',
  ];
  for (let i = 0; i < 3; i++) {
    run.events.push('cnb-03', 'cnb-05', 'cnb-04', 'cnb-05', 'cnb-07', 'cnb-08');
    run.events.push(
      'vies-100',
      'vies-200',
      'vies-301',
      'vies-600',
      'vies-00111',
      'vies-00112',
      'vies-998',
      'vies-00113',
    );
  }
  return run;
}

test('matches all finance calls to the tested images and provider events in any order', () => {
  const run = sample();
  run.events.reverse();
  verifyCoverage(run, run.expected);
});
for (const [reason, change] of Object.entries({
  'missing TLS run': (r) => delete r.finance,
  'missing client results': (r) => delete r.finance.cnb,
  'different Fio HTTP image': (r) => (r.finance.fio.http = r.images.merk),
  'different VIES stdio image': (r) => (r.finance.vies.stdio = r.images.cnb),
  'another HTTP call replacing stdio': (r) => {
    r.finance.fio.calls.stdio--;
    r.finance.fio.calls['2025-11-25']++;
  },
  'extra request from a rate-limited tool': (r) => r.events.push('fio-period'),
  'missing provider evidence': (r) => delete r.events,
  'dropped deadline cancellation': (r) => r.events.splice(r.events.indexOf('vies-closed'), 1),
  'duplicate request replacing another date': (r) =>
    (r.events[r.events.indexOf('cnb-04')] = 'cnb-03'),
  'unexpected request after a redirect': (r) => r.events.push('unexpected'),
}))
  test(`rejects ${reason}`, () => {
    const run = sample();
    change(run);
    assert.throws(() => verifyCoverage(run, run.expected), assert.AssertionError);
  });
