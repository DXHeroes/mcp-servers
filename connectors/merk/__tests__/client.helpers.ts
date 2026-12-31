/**
 * Shared setup for the MerkClient unit suites.
 *
 * Deliberately not named `*.test.ts` so Vitest does not collect it as a suite.
 * Every `client.*.test.ts` file imports the same fetch double and lifecycle
 * bodies from here, so the setup cannot drift between them.
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { beforeEach, expect, vi } from 'vitest';
import { MerkClient } from '../src/client.js';

/** The single `fetch` double every client suite installs and asserts against. */
export const mockFetch = vi.fn();

/** The API key the client under test is constructed with. */
export const TEST_API_KEY = 'test-api-key-123';

// A stubbed fetch cannot prevent safeFetch's earlier DNS lookup.
const dnsSetup = 'Import ./mock-dns.js before the Merk client or kit.';
if (!vi.isMockFunction(lookup)) throw new Error(dnsSetup);

// Server routing tests use the same doubles without calling beginClientTest.
beforeEach(() => {
  vi.mocked(lookup).mockClear();
  mockFetch.mockClear();
});

/** Stub `fetch` and build a fresh client. */
export function beginClientTest(): MerkClient {
  vi.stubGlobal('fetch', mockFetch);
  return new MerkClient(TEST_API_KEY);
}

/** The matching `afterEach` body. */
export function endClientTest(): void {
  vi.unstubAllGlobals();
  // The kit can retain the real resolver if loaded too early. Check every request.
  const hosts = mockFetch.mock.calls
    .map(([url]) => new URL(url).hostname.replace(/^\[|\]$/g, ''))
    .filter((host) => !isIP(host));
  const expectedLookups = hosts.map((host) => [host, { all: true }]);
  expect(vi.mocked(lookup).mock.calls, dnsSetup).toEqual(expectedLookups);
}

// Helper to create a mock Response
export function mockResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data)),
  };
}
