import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

import { ApiClient, ApiError, TokenStore } from '../src/api/client';

const memStore = (): TokenStore & { data: any } => {
  const s: any = {
    data: null,
    load: async () => s.data,
    save: async (t: any) => { s.data = t; },
    clear: async () => { s.data = null; },
  };
  return s;
};
const res = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

describe('ApiClient', () => {
  it('sends the bearer token and parses JSON', async () => {
    const store = memStore();
    store.data = { access: 'A1', refresh: 'R1' };
    const f = vi.fn(async () => res(200, { ok: true }));
    const c = new ApiClient('http://x', store, f as any);
    expect(await c.get('/me')).toEqual({ ok: true });
    expect((f.mock.calls[0] as any)[1].headers.Authorization).toBe('Bearer A1');
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const store = memStore();
    store.data = { access: 'OLD', refresh: 'R1' };
    const f = vi.fn(async (url: string, init: any) => {
      if (url.endsWith('/auth/refresh')) return res(200, { access_token: 'NEW', refresh_token: 'R2' });
      return init.headers.Authorization === 'Bearer NEW' ? res(200, { v: 1 }) : res(401, { error: { code: 'invalid_token', message: 'x' } });
    });
    const c = new ApiClient('http://x', store, f as any);
    expect(await c.get('/me')).toEqual({ v: 1 });
    expect(store.data).toEqual({ access: 'NEW', refresh: 'R2' });
  });

  it('shares ONE refresh between concurrent 401s (a rotating token must not be used twice)', async () => {
    const store = memStore();
    store.data = { access: 'OLD', refresh: 'R1' };
    let refreshCalls = 0;
    const f = vi.fn(async (url: string, init: any) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 20));
        return res(200, { access_token: 'NEW', refresh_token: 'R2' });
      }
      return init.headers.Authorization === 'Bearer NEW' ? res(200, { v: 1 }) : res(401, { error: { code: 'invalid_token', message: 'x' } });
    });
    const c = new ApiClient('http://x', store, f as any);
    const out = await Promise.all([c.get('/a'), c.get('/b'), c.get('/c')]);
    expect(out).toEqual([{ v: 1 }, { v: 1 }, { v: 1 }]);
    expect(refreshCalls).toBe(1);
  });

  it('clears the session and signals when refresh is rejected', async () => {
    const store = memStore();
    store.data = { access: 'OLD', refresh: 'R1' };
    const f = vi.fn(async (url: string) => (url.endsWith('/auth/refresh') ? res(401, { error: { code: 'invalid_refresh', message: 'x' } }) : res(401, { error: { code: 'invalid_token', message: 'x' } })));
    const c = new ApiClient('http://x', store, f as any);
    const ended = vi.fn();
    c.onSessionEnded = ended;
    await expect(c.get('/me')).rejects.toMatchObject({ status: 401 });
    expect(ended).toHaveBeenCalledTimes(1);
    expect(store.data).toBeNull();
  });

  it('does NOT log the user out when the network drops during refresh', async () => {
    const store = memStore();
    store.data = { access: 'OLD', refresh: 'R1' };
    const f = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) throw new TypeError('Network request failed');
      return res(401, { error: { code: 'invalid_token', message: 'x' } });
    });
    const c = new ApiClient('http://x', store, f as any);
    const ended = vi.fn();
    c.onSessionEnded = ended;
    await expect(c.get('/me')).rejects.toMatchObject({ status: 0, code: 'network' });
    expect(ended).not.toHaveBeenCalled();
    expect(store.data).toEqual({ access: 'OLD', refresh: 'R1' });
  });

  it('maps server errors and network failures to ApiError', async () => {
    const store = memStore();
    const bad = new ApiClient('http://x', store, (async () => res(409, { error: { code: 'slot_taken', message: 'Taken' } })) as any);
    await expect(bad.post('/bookings', {})).rejects.toMatchObject({ status: 409, code: 'slot_taken', message: 'Taken' });
    const down = new ApiClient('http://x', store, (async () => { throw new TypeError('fail'); }) as any);
    const e = await down.get('/x').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.isNetwork).toBe(true);
  });

  it('does not attach or refresh tokens for unauthenticated calls', async () => {
    const store = memStore();
    const f = vi.fn(async () => res(401, { error: { code: 'invalid_otp', message: 'bad code' } }));
    const c = new ApiClient('http://x', store, f as any);
    await expect(c.request('POST', '/auth/otp/verify', { body: {}, auth: false })).rejects.toMatchObject({ code: 'invalid_otp' });
    expect(f).toHaveBeenCalledTimes(1);
  });
});
