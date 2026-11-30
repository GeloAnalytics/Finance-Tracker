import { describe, expect, it } from 'vitest';
import { findUpdate } from './update.js';

const url = 'https://github.com/GeloAnalytics/Finance-Tracker/releases/download/v1.2.0/OneHarbor.apk';
const release = (extra: object = {}) => ({
  tag_name: 'v1.2.0',
  assets: [{ name: 'OneHarbor.apk', browser_download_url: url }],
  ...extra,
});

describe('findUpdate', () => {
  it('offers a newer release with its download link', () => {
    expect(findUpdate(release(), 'v1.1.9')).toEqual({ version: '1.2.0', url });
    expect(findUpdate(release(), '1.0')).toEqual({ version: '1.2.0', url });
  });

  it('compares version numbers as numbers', () => {
    expect(findUpdate(release({ tag_name: 'v1.10.0' }), 'v1.9.0')?.version).toBe('1.10.0');
  });

  it('stays quiet on the same or a newer version', () => {
    expect(findUpdate(release(), 'v1.2.0')).toBeNull();
    expect(findUpdate(release(), 'v2.0.0')).toBeNull();
  });

  it('ignores test builds, drafts and pre-releases', () => {
    expect(findUpdate(release(), 'dev-7')).toBeNull();
    expect(findUpdate(release({ tag_name: 'test-build' }), 'v1.0.0')).toBeNull();
    expect(findUpdate(release({ draft: true }), 'v1.0.0')).toBeNull();
    expect(findUpdate(release({ prerelease: true }), 'v1.0.0')).toBeNull();
  });

  it('needs the signed APK on GitHub', () => {
    expect(findUpdate(release({ assets: [] }), 'v1.0.0')).toBeNull();
    const elsewhere = [{ name: 'OneHarbor.apk', browser_download_url: 'https://example.com/OneHarbor.apk' }];
    expect(findUpdate(release({ assets: elsewhere }), 'v1.0.0')).toBeNull();
    expect(findUpdate(null, 'v1.0.0')).toBeNull();
  });
});
