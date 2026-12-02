import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Android app can open the live website or carry its own pages; the API
// address has to come out right in both.
const native = vi.hoisted(() => ({ value: true }));
vi.mock('./platform', () => ({ isNativeApp: () => native.value }));

import { getApiBase } from './config';

describe('API address in the Android app', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_ORIGIN', '');
    vi.stubEnv('VITE_API_URL', '');
    native.value = true;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('uses the website it opened as its own server', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example', hostname: 'app.example' } });
    expect(getApiBase()).toBe('/api');
  });

  it('refuses to guess when it carries its own pages and has no server address', () => {
    vi.stubGlobal('window', { location: { origin: 'https://localhost', hostname: 'localhost' } });
    expect(getApiBase()).toBe('https://server-not-configured.invalid/api');
  });

  it('uses the configured server when it carries its own pages', () => {
    vi.stubEnv('VITE_API_ORIGIN', 'https://app.example/');
    vi.stubGlobal('window', { location: { origin: 'https://localhost', hostname: 'localhost' } });
    expect(getApiBase()).toBe('https://app.example/api');
  });

  it('is unchanged in a normal browser', () => {
    native.value = false;
    vi.stubGlobal('window', { location: { origin: 'https://app.example', hostname: 'app.example' } });
    expect(getApiBase()).toBe('/api');
    vi.stubGlobal('window', { location: { origin: 'http://localhost:5173', hostname: 'localhost' } });
    expect(getApiBase()).toBe('http://localhost:3001/api');
  });
});
