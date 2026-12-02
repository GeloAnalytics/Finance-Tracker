// Builds the web client for the Android app and copies it into android/.
//   VITE_API_ORIGIN=https://your-app.vercel.app npm run build:android
// By default the app opens the live website at that address (see
// capacitor.config.ts); ANDROID_BUNDLED=1 builds one that carries its own pages.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const origin = (process.env.VITE_API_ORIGIN || '').trim();

if (!/^https:\/\/[^/]+/i.test(origin)) {
  console.error(
    'Set VITE_API_ORIGIN to the HTTPS address of your deployed OneHarbor server, '
    + 'for example https://your-app.vercel.app. The app cannot sign in without it.',
  );
  process.exit(1);
}

execSync('npm run build', { stdio: 'inherit' });

// The page shown when the live site cannot be reached; it links back to the site.
const site = origin.replace(/\/+$/, '').replace(/\/api$/i, '');
const offline = readFileSync('android-offline/offline.html', 'utf8').replaceAll('__SERVER_URL__', site);
writeFileSync('dist/offline.html', offline);

execSync('npx cap sync android', { stdio: 'inherit' });
const mode = process.env.ANDROID_BUNDLED === '1' ? 'bundled pages' : `opens ${site}`;
console.log(`Android project updated (${mode}). API server: ${origin}`);
