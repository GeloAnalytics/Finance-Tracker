import type { CapacitorConfig } from '@capacitor/cli';

// The Android app bundles the built web client and talks to the deployed API
// over HTTPS. The server URL is baked in at build time (VITE_API_ORIGIN).
const config: CapacitorConfig = {
  appId: 'com.geloanalytics.oneharbor',
  appName: 'OneHarbor',
  webDir: 'dist',
  backgroundColor: '#172b4d',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // Light status bar icons over the navy header; insets are exposed to CSS.
    SystemBars: { style: 'DARK', insetsHandling: 'css' },
  },
};

export default config;
