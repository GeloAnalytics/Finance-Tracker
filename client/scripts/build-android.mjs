// Builds the web client for the Android app and copies it into android/.
//   VITE_API_ORIGIN=https://your-app.vercel.app npm run build:android
import { execSync } from 'node:child_process';

const origin = (process.env.VITE_API_ORIGIN || '').trim();

if (!/^https:\/\/[^/]+/i.test(origin)) {
  console.error(
    'Set VITE_API_ORIGIN to the HTTPS address of your deployed OneHarbor server, '
    + 'for example https://your-app.vercel.app. The app cannot sign in without it.',
  );
  process.exit(1);
}

execSync('npm run build', { stdio: 'inherit' });
execSync('npx cap sync android', { stdio: 'inherit' });
console.log(`Android project updated. API server: ${origin}`);
