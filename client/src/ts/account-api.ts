// Account settings. Kept out of api.ts: these only exist for a real account,
// so demo mode has nothing to mirror (the screen explains that instead).
import { setAuthToken } from './auth.js';
import { request } from './http.js';

export interface AccountExport {
  format: 'oneharbor-export';
  version: number;
  exported_at: string;
  [table: string]: unknown;
}

export const accountApi = {
  exportData: () => request<AccountExport>('/account/export'),

  /** Changes the password. Every other session ends; this one gets a new token. */
  changePassword: async (currentPassword: string, newPassword: string): Promise<void> => {
    const res = await request<{ ok: boolean; token?: string }>('/account/password', {
      method: 'POST',
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
    // Only kept where the app uses bearer tokens; elsewhere the cookie was renewed.
    if (res.token) setAuthToken(res.token);
  },

  logoutEverywhere: async (): Promise<void> => {
    await request<{ ok: boolean }>('/account/logout-all', { method: 'POST' });
    setAuthToken(null);
  },

  deleteAccount: async (password: string): Promise<void> => {
    await request<{ ok: boolean }>('/account', { method: 'DELETE', body: JSON.stringify({ password }) });
    setAuthToken(null);
  },
};
