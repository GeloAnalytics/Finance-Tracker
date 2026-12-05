// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../main.js', () => ({ showToast: vi.fn() }));
vi.mock('../auth.js', () => ({
  checkSession: vi.fn(async () => ({ authenticated: true, user: { id: 7, username: 'maria<b>', email: 'maria@example.com' } })),
  setAuthToken: vi.fn(),
}));
vi.mock('../account-api.js', () => ({
  accountApi: {
    exportData: vi.fn(),
    changePassword: vi.fn(),
    logoutEverywhere: vi.fn(),
    deleteAccount: vi.fn(),
  },
}));
vi.mock('../platform.js', () => ({ saveTextFile: vi.fn() }));

import { showToast } from '../main.js';
import { accountApi } from '../account-api.js';
import { saveTextFile } from '../platform.js';
import { $, fill, submit, text, until } from '../test/dom';
import { renderAccount } from './account';

const api = vi.mocked(accountApi);
const reload = vi.fn();

beforeEach(async () => {
  sessionStorage.clear();
  document.body.innerHTML = '<div id="page-container"></div><div id="toast-container"></div>';
  Object.values(api).forEach((fn) => fn.mockReset());
  vi.mocked(showToast).mockClear();
  vi.stubGlobal('location', { ...window.location, reload });
  reload.mockClear();
  await renderAccount();
});
afterEach(() => vi.unstubAllGlobals());

const error = (form: string) => $(`#${form} .form-error`);

describe('account page', () => {
  it('shows who is signed in, escaped', () => {
    expect([...document.querySelectorAll('.account-facts dd')].map(text)).toEqual(['maria<b>', 'maria@example.com']);
    expect($('.account-facts').innerHTML).toContain('maria&lt;b&gt;');
  });

  it('explains there is no account in the demo', async () => {
    sessionStorage.setItem('fw_demo_mode', '1');
    await renderAccount();
    expect(text($('#page-container'))).toContain('The demo has no account');
    expect(document.getElementById('password-form')).toBeNull();
  });

  describe('change password', () => {
    const change = (current: string, next: string, confirm: string) => {
      fill($('#current-password'), current);
      fill($('#new-password'), next);
      fill($('#confirm-password'), confirm);
      submit($('#password-form'));
    };

    it('checks the new password before asking the server', async () => {
      change('old-password', 'short', 'short');
      await until(() => expect(text(error('password-form'))).toMatch(/at least 8/));
      change('old-password', 'new-password-1', 'new-password-2');
      await until(() => expect(text(error('password-form'))).toMatch(/do not match/));
      expect(api.changePassword).not.toHaveBeenCalled();
    });

    it('shows what the server says, such as a wrong current password', async () => {
      api.changePassword.mockRejectedValueOnce(new Error('Your current password is incorrect'));
      change('wrong', 'new-password-1', 'new-password-1');
      await until(() => expect(text(error('password-form'))).toBe('Your current password is incorrect'));
      expect($<HTMLButtonElement>('#password-form button[type="submit"]').disabled).toBe(false);
    });

    it('changes it and clears the form', async () => {
      api.changePassword.mockResolvedValueOnce();
      change('old-password', 'new-password-1', 'new-password-1');
      await until(() => expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/Password changed/), 'success'));
      expect(api.changePassword).toHaveBeenCalledWith('old-password', 'new-password-1');
      expect($<HTMLInputElement>('#new-password').value).toBe('');
      expect(error('password-form').hidden).toBe(true);
    });
  });

  it('downloads all data as one JSON file', async () => {
    api.exportData.mockResolvedValueOnce({ format: 'oneharbor-export', version: 1, exported_at: '2026-12-05T10:00:00Z', transactions: [] });
    $('#btn-export-all').click();
    await until(() => expect(saveTextFile).toHaveBeenCalled());
    const [name, content, type] = vi.mocked(saveTextFile).mock.calls[0];
    expect(name).toBe('oneharbor-export-2026-12-05.json');
    expect(JSON.parse(content)).toMatchObject({ format: 'oneharbor-export', transactions: [] });
    expect(type).toBe('application/json');
  });

  it('signs out everywhere after confirming, then reloads to the login screen', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    api.logoutEverywhere.mockResolvedValueOnce();
    $('#btn-logout-all').click();
    await until(() => expect(reload).toHaveBeenCalled());
  });

  describe('delete account', () => {
    it('needs the password and the word DELETE', async () => {
      submit($('#delete-form'));
      await until(() => expect(text(error('delete-form'))).toMatch(/Enter your password/));
      fill($('#delete-password'), 'right-password');
      fill($('#delete-confirm'), 'delete it');
      submit($('#delete-form'));
      await until(() => expect(text(error('delete-form'))).toMatch(/Type DELETE/));
      expect(api.deleteAccount).not.toHaveBeenCalled();
    });

    it('deletes the account and reloads', async () => {
      api.deleteAccount.mockResolvedValueOnce();
      fill($('#delete-password'), 'right-password');
      fill($('#delete-confirm'), 'delete');
      submit($('#delete-form'));
      await until(() => expect(reload).toHaveBeenCalled());
      expect(api.deleteAccount).toHaveBeenCalledWith('right-password');
    });
  });
});
