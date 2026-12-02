import type { CapacitorConfig } from '@capacitor/cli';

// The Android app opens the live OneHarbor website, so every deploy reaches the
// phone with no new APK. The address is VITE_API_ORIGIN (the same address the
// app signs in to). Set ANDROID_BUNDLED=1 to build the old kind instead, which
// carries its own copy of the pages and works offline.
const origin = (process.env.VITE_API_ORIGIN || '').trim().replace(/\/+$/, '').replace(/\/api$/i, '');
const live = /^https:\/\/[^/]+/i.test(origin) && process.env.ANDROID_BUNDLED !== '1';

const config: CapacitorConfig = {
  appId: 'com.geloanalytics.oneharbor',
  appName: 'OneHarbor',
  webDir: 'dist',
  backgroundColor: '#172b4d',
  server: {
    androidScheme: 'https',
    ...(live ? { url: origin, errorPath: 'offline.html' } : {}),
  },
  plugins: {
    // Light status bar icons over the navy header; insets are exposed to CSS.
    SystemBars: { style: 'DARK', insetsHandling: 'css' },
  },
};

export default config;
