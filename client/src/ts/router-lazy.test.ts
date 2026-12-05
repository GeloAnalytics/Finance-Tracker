// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyPage, prefetchPages } from './router';

const reload = vi.fn();

beforeEach(() => {
  sessionStorage.clear();
  reload.mockClear();
  vi.stubGlobal('location', { ...window.location, reload });
});
afterEach(() => vi.unstubAllGlobals());

describe('lazy pages', () => {
  it('downloads the page the first time it opens, then renders it', async () => {
    const render = vi.fn();
    const load = vi.fn(async () => render);
    const page = lazyPage(load);
    expect(load).not.toHaveBeenCalled();
    await page();
    expect(load).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('reloads once when a page file is gone after a deploy, but never loops', async () => {
    const page = lazyPage(async () => { throw new TypeError('Failed to fetch dynamically imported module'); });
    await expect(page()).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1);
    // Still failing after the reload (offline, say): show the error instead of reloading again.
    await expect(page()).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('allows a reload again after a page loads successfully', async () => {
    let fail = true;
    const page = lazyPage(async () => {
      if (fail) throw new TypeError('gone');
      return () => {};
    });
    await expect(page()).rejects.toThrow();
    fail = false;
    await page();
    fail = true;
    await expect(page()).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('prefetches registered pages when the browser is idle, ignoring failures', async () => {
    const ok = vi.fn(async () => () => {});
    const broken = vi.fn(async () => { throw new Error('offline'); });
    lazyPage(ok);
    lazyPage(broken);
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    prefetchPages();
    expect(ok).toHaveBeenCalled();
    expect(broken).toHaveBeenCalled();
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
  });
});
