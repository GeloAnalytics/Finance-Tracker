// Tells Android users when a newer APK has been released. The web app needs
// none of this: reloading the page already gets the newest version.
import { isNativeApp } from './platform.js';
import { AppUpdate, findUpdate } from './utils/update.js';

const LATEST_RELEASE = 'https://api.github.com/repos/GeloAnalytics/Finance-Tracker/releases/latest';
// GitHub allows 60 anonymous requests an hour from one address.
const RECHECK_AFTER_MS = 60 * 60 * 1000;

/** A card outside #app, so changing screens does not remove it. */
export function showUpdateNotice(update: AppUpdate, onDismiss: () => void): void {
  document.getElementById('update-notice')?.remove();

  const notice = document.createElement('div');
  notice.id = 'update-notice';
  notice.className = 'update-notice';
  notice.setAttribute('role', 'status');
  notice.innerHTML = `
    <div>
      <strong>Update available</strong>
      <p></p>
    </div>
    <div class="actions">
      <button type="button" class="btn btn-on-navy btn-sm">Later</button>
      <a class="btn btn-mint btn-sm">Update</a>
    </div>
  `;
  notice.querySelector('p')!.textContent = `OneHarbor ${update.version} is ready to download.`;
  // Capacitor hands links to other sites to the phone's browser.
  notice.querySelector('a')!.href = update.url;
  notice.querySelector('button')!.addEventListener('click', () => {
    notice.remove();
    onDismiss();
  });
  document.body.appendChild(notice);
}

/** Checks when the app opens, and again when it is brought back to the front. */
export async function watchForUpdates(): Promise<void> {
  if (!isNativeApp()) return;
  const { App } = await import('@capacitor/app');

  let checkedAt = 0;
  let dismissed = '';
  const check = async () => {
    if (Date.now() - checkedAt < RECHECK_AFTER_MS) return;
    checkedAt = Date.now();
    try {
      const response = await fetch(LATEST_RELEASE, { headers: { Accept: 'application/vnd.github+json' } });
      // 404 until the first release is published.
      if (!response.ok) return;
      const update = findUpdate(await response.json(), (await App.getInfo()).version);
      if (update && update.version !== dismissed) {
        showUpdateNotice(update, () => { dismissed = update.version; });
      }
    } catch {
      // Offline: try again the next time the app is resumed.
      checkedAt = 0;
    }
  };

  await App.addListener('resume', () => void check());
  await check();
}
