// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

// The Android app keeps a bearer token instead of relying on the cookie.
vi.mock('./platform.js', () => ({ isNativeApp: () => true }));

import { getAuthToken, logout, setAuthToken } from './auth';

describe('logout', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the session so the server can end it, then forgets it', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', fetch);
    setAuthToken('session-token');

    await logout();

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toMatch(/\/auth\/logout$/);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer session-token' });
    expect(getAuthToken()).toBeNull();
  });

  it('still forgets the session when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    setAuthToken('session-token');
    await logout();
    expect(getAuthToken()).toBeNull();
  });
});
