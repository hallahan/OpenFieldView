import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const SHOWCASE = { books: [{ id: 'k3x9wq' }] };

/** Runs a call to the end, letting its waits between tries pass at once. */
async function settled<T>(p: Promise<T>): Promise<{ value?: T; error?: unknown }> {
  const out = p.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return out;
}

describe('reading from the API', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks again when the connection drops or the server has a moment', async () => {
    vi.useFakeTimers();
    const fetched = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(new Response('<html>Worker exceeded resource limits</html>', { status: 503 }))
      .mockResolvedValueOnce(json(200, SHOWCASE));
    vi.stubGlobal('fetch', fetched);
    expect(await settled(api.showcase())).toEqual({ value: SHOWCASE });
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it('gives up after three tries and says why', async () => {
    vi.useFakeTimers();
    const fetched = vi.fn(async () => json(500, { error: 'Something went wrong on the server. Try again.' }));
    vi.stubGlobal('fetch', fetched);
    const { error } = await settled(api.showcase());
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 500, message: 'Something went wrong on the server. Try again.' });
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it("doesn't ask again for an answer that won't change", async () => {
    vi.useFakeTimers();
    for (const answer of [json(404, { error: 'No such field book.' }), json(503, { error: 'No database here.', noStorage: true })]) {
      const fetched = vi.fn(async () => answer);
      vi.stubGlobal('fetch', fetched);
      expect((await settled(api.book('k3x9wq'))).error).toBeInstanceOf(ApiError);
      expect(fetched).toHaveBeenCalledTimes(1);
    }
  });

  it('tells a device that knows it is offline at once', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { onLine: false });
    const fetched = vi.fn(async () => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', fetched);
    expect((await settled(api.showcase())).error).toMatchObject({ status: 0 });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('sends a change only once, since it may have arrived', async () => {
    vi.useFakeTimers();
    const fetched = vi.fn(async () => Promise.reject(new TypeError('Load failed')));
    vi.stubGlobal('fetch', fetched);
    expect((await settled(api.createBook('Rodman'))).error).toMatchObject({ status: 0 });
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
