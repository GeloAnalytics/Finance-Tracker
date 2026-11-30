// Decides whether a published GitHub release is newer than the installed app.

const APK_NAME = 'OneHarbor.apk';

export interface AppUpdate {
  version: string;
  url: string;
}

interface Release {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string }[];
}

/** "v1.2.3" or "1.2" as numbers; null for anything else, such as "dev-7". */
function parseVersion(value: string): number[] | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(value.trim());
  return match ? [1, 2, 3].map((i) => Number(match[i] ?? 0)) : null;
}

function isNewer(latest: number[], current: number[]): boolean {
  const i = latest.findIndex((part, index) => part !== current[index]);
  return i !== -1 && latest[i] > current[i];
}

/**
 * The update to offer, or null. Test builds ("dev-7") are never prompted: they
 * are signed differently, so a release cannot install over them.
 */
export function findUpdate(release: Release | null, installed: string): AppUpdate | null {
  if (!release || release.draft || release.prerelease) return null;
  const latest = parseVersion(release.tag_name ?? '');
  const current = parseVersion(installed);
  if (!latest || !current || !isNewer(latest, current)) return null;

  const url = release.assets?.find((asset) => asset.name === APK_NAME)?.browser_download_url;
  if (!url?.startsWith('https://github.com/')) return null;
  return { version: latest.join('.'), url };
}
