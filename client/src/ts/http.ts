/// <reference types="vite/client" />
// OneHarbor — fetch wrapper shared by api.ts and every feature module's api.

import { getApiBase } from './config.js';
import { getAuthToken, setAuthToken } from './auth.js';
import { todayString } from './utils/date.js';

const BASE = getApiBase();

async function send(url: string, options?: RequestInit): Promise<Response> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    // The server runs in UTC; this is the date the user is actually on.
    'X-Client-Date': todayString(),
    ...(options?.headers as Record<string, string> || {}),
  };
  if (token && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE}${url}`, {
    credentials: 'include',
    ...options,
    headers,
  });
  if (res.status === 401) {
    // Session expired or missing — reload to show the login screen.
    setAuthToken(null);
    window.location.reload();
    throw new Error('Session expired');
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res;
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  return (await send(url, options)).json();
}

/** For an endpoint that answers with a file rather than JSON. */
export async function requestBlob(url: string): Promise<Blob> {
  return (await send(url)).blob();
}

// URLSearchParams would send an unset filter as the text "undefined".
export function query(params: Record<string, string | number | undefined> = {}): string {
  const set = Object.entries(params).filter(([, value]) => value !== undefined && value !== '');
  return set.length ? '?' + new URLSearchParams(set.map(([key, value]) => [key, String(value)])).toString() : '';
}
