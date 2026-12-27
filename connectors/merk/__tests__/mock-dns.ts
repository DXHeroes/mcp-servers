import { vi } from 'vitest';

// Load before the client so safeFetch still validates the host, entirely offline.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}));
