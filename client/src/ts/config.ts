/// <reference types="vite/client" />
import { isNativeApp } from './platform.js';

const isLocalHost = (hostname: string) => /^(localhost|127\.0\.0\.1)$/.test(hostname);

/**
 * Resolve the API endpoint used by both auth and the data client.
 *
 * VITE_API_ORIGIN is an optional API origin override for split deployments.
 * VITE_API_URL remains supported for local/manual deployments and may already
 * include the /api path. The single-project Vercel deployment uses /api.
 */
export function getApiBase(): string {
  const configured = (
    import.meta.env.VITE_API_ORIGIN || import.meta.env.VITE_API_URL || ''
  ).trim();

  if (!configured) {
    if (isNativeApp()) {
      // The app opens the live website, which is its own server: use /api.
      if (typeof window !== 'undefined' && !isLocalHost(window.location.hostname)) return '/api';
      // An app carrying its own pages is served from "localhost", where nothing
      // listens. `npm run build:android` refuses to build without a server URL.
      return 'https://server-not-configured.invalid/api';
    }

    // Local preview/static servers do not have Vite's /api proxy. Point local
    // browsers directly at the API so `npm run preview` and Live Server work
    // the same way as `npm run dev`; deployed builds use same-origin /api.
    const isLocalBrowser = typeof window !== 'undefined' && isLocalHost(window.location.hostname);
    return isLocalBrowser ? 'http://localhost:3001/api' : '/api';
  }
  if (configured.startsWith('/')) {
    return configured.replace(/\/+$/, '') || '/api';
  }

  const origin = /^https?:\/\//i.test(configured)
    ? configured
    : `https://${configured}`;
  const normalized = origin.replace(/\/+$/, '');
  return /\/api$/i.test(normalized) ? normalized : `${normalized}/api`;
}

/**
 * Same-origin web deployments authenticate with the httpOnly cookie alone, so
 * no script can read the session. The Android app and split-origin deployments
 * cannot rely on that cookie and keep a bearer token instead.
 */
export function usesBearerToken(base: string = getApiBase()): boolean {
  if (isNativeApp()) return true;
  if (base.startsWith('/')) return false;
  return typeof window !== 'undefined' && new URL(base).origin !== window.location.origin;
}
