import { expect, it, vi } from 'vitest';
import { parseExactJson, readLimitedText } from '../src/index.js';

it('preserves numeric spelling at every depth and rejects invalid JSON safely', () => {
  expect(parseExactJson('{"a":[9007199254740993,-0,1.2300,1e-10,null,true,"001"]}')).toEqual({
    a: ['9007199254740993', '-0', '1.2300', '1e-10', null, true, '001'],
  });
  expect(() => parseExactJson('private response')).toThrow(/^Invalid JSON$/);
});

it('counts streamed bytes even across UTF-8 boundaries and ignores headers', async () => {
  const response = () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(Uint8Array.of(0xc4));
          c.enqueue(Uint8Array.of(0x8d));
          c.close();
        },
      }),
      { headers: { 'content-length': '1' } },
    );
  expect(await readLimitedText(response(), 2)).toBe('č');
  await expect(readLimitedText(response(), 1)).rejects.toMatchObject({ code: 'TOO_LARGE' });
});

it.each([0xff, 0xc4])('rejects invalid or incomplete UTF-8 (%i)', async (byte) => {
  await expect(readLimitedText(new Response(Uint8Array.of(byte)), 1)).rejects.toMatchObject({
    code: 'INVALID_UTF8',
  });
});

it('cancels a pending read without waiting for underlying cleanup', async () => {
  const controller = new AbortController();
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const response = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(Uint8Array.of(1));
      },
      cancel,
    }),
  );
  const pending = readLimitedText(response, 10, controller.signal);
  await Promise.resolve();
  controller.abort(new Error('private reason'));
  await expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
  expect(cancel).toHaveBeenCalledOnce();
  expect(response.body?.locked).toBe(false);
});

it('cancels on overflow and sanitizes transport failures', async () => {
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(2));
      },
      cancel,
    }),
  );
  await expect(readLimitedText(response, 1)).rejects.toMatchObject({ code: 'TOO_LARGE' });
  expect(cancel).toHaveBeenCalledOnce();
  const broken = new Response(
    new ReadableStream({
      pull() {
        throw new Error('private');
      },
    }),
  );
  await expect(readLimitedText(broken, 2)).rejects.toThrow(/^Response read failed$/);
});
