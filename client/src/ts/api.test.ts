import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';

describe('API query strings', () => {
  afterEach(() => vi.unstubAllGlobals());

  const capture = () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal('fetch', fetch);
    return () => String(fetch.mock.calls[0][0]);
  };

  it('leaves unset filters out instead of sending "undefined"', async () => {
    const url = capture();
    await api.getTransactions({ search: undefined, type: '', from: undefined, limit: '20', offset: '0' } as any);
    expect(url()).toMatch(/\/transactions\?limit=20&offset=0$/);
  });

  it('sends no query at all when nothing is set', async () => {
    const url = capture();
    await api.getBills();
    expect(url()).toMatch(/\/bills$/);
  });
});
