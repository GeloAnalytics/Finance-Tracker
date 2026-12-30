// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const broken = (message: string, stackLines: string[], name = 'TypeError') => {
  const error = new TypeError(message);
  error.name = name;
  error.stack = `${name}: ${message}\n${stackLines.join('\n')}`;
  return error;
};

describe('browser error reports', () => {
  let fetch: ReturnType<typeof vi.fn>;
  let own: string;
  let reportBrowserError: (error: unknown) => void;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('PROD', true);
    window.location.href = 'https://app.example/#wallets?name=Maria';
    own = `    at openWallet (${window.location.origin}/assets/wallets-Ab_1-2.js:3:45)`;
    fetch = vi.fn().mockResolvedValue({});
    vi.stubGlobal('fetch', fetch);
    ({ reportBrowserError } = await import('./error-report'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends the kind of error, the page and the place, never the message', () => {
    reportBrowserError(broken("Cannot create property 'x' on string 'Maria owes 5000'", [own]));
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/client-errors');
    expect(options.credentials).toBe('omit');
    expect(JSON.parse(options.body)).toEqual({
      type: 'TypeError',
      page: 'wallets',
      frames: [{ function: 'openWallet', filename: '/assets/wallets-Ab_1-2.js', lineno: 3, colno: 45 }],
    });
    expect(options.body).not.toMatch(/Maria|5000/);
  });

  it('reads Firefox and Safari stacks', () => {
    const error = broken('x', []);
    error.stack = `save@${window.location.origin}/assets/a.js:1:2`;
    reportBrowserError(error);
    expect(JSON.parse(fetch.mock.calls[0][1].body).frames[0].function).toBe('save');
  });

  it('stays quiet about app messages, lost connections and browser extensions', () => {
    reportBrowserError(broken('Item not found', [own], 'Error'));
    reportBrowserError(broken('Failed to fetch', [own]));
    reportBrowserError(broken('x', ['    at f (chrome-extension://abc/assets/a.js:1:2)']));
    reportBrowserError('text');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the same error once', () => {
    reportBrowserError(broken('x', [own]));
    reportBrowserError(broken('x', [own]));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
