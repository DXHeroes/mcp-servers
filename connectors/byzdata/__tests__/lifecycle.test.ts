import { setImmediate as turn } from 'node:timers/promises';
import { withToolCallContext } from '@dxheroes/mcp-kit';
import { expect, it, vi } from 'vitest';
import { ByzdataMcpServer } from '../src/server.js';
import { ARES_SUBJECT_URL, ARES_VR_URL, ISIR_URL, parseError } from './helpers.js';

function hostWith(safeFetch: (input: string | URL) => Promise<Response>) {
  let active = 0;
  return {
    signal: new AbortController().signal,
    safeFetch,
    get active() {
      return active;
    },
    async trackWork<T>(run: () => Promise<T>) {
      active++;
      try {
        return await run();
      } finally {
        active--;
      }
    },
  };
}

it('releases an unused error body without holding up the registry error', async () => {
  const server = new ByzdataMcpServer();
  await server.initialize();
  let release!: () => void;
  const cancelled = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cancel = vi.fn(async () => {
    await cancelled;
    throw new Error('Already disconnected');
  });
  const failure = new Response(new ReadableStream({ cancel }), { status: 503 });
  const host = hostWith(async (input) =>
    ARES_SUBJECT_URL.test(input.toString()) ? failure : Response.json({ zaznamy: [] }),
  );
  try {
    await expect(
      withToolCallContext(host, () => server.readResource('company://12345678/overview')),
    ).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    await turn();
    expect(cancel).toHaveBeenCalledOnce();
    expect(host.active).toBe(1);
  } finally {
    release();
    await turn();
    await server.close();
  }
  expect(host.active).toBe(0);
});

it.each(['resource', 'tool'])(
  'retains a pending registry response when another lookup fails during a %s request',
  async (kind) => {
    const server = new ByzdataMcpServer();
    await server.initialize();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const slow = new Response(
      new ReadableStream({
        start(controller) {
          body = controller;
        },
      }),
    );
    const host = hostWith(async (input) => {
      const url = input.toString();
      if (ARES_SUBJECT_URL.test(url)) return new Response(null, { status: 503 });
      if ((kind === 'resource' ? ARES_VR_URL : ISIR_URL).test(url)) return slow;
      return Response.json({ zaznamy: [] });
    });
    try {
      if (kind === 'resource') {
        await expect(
          withToolCallContext(host, () => server.readResource('company://12345678/overview')),
        ).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
      } else {
        const result = await withToolCallContext(host, () =>
          server.callTool('check_company_health', { ico: '12345678' }),
        );
        expect(parseError(result).error).toBe('UPSTREAM_UNAVAILABLE');
      }
      await turn();
      expect(slow.bodyUsed).toBe(true);
      expect(host.active).toBe(1);
    } finally {
      body.error(new Error('late read failure'));
      await turn();
      await server.close();
    }
    expect(host.active).toBe(0);
  },
);
