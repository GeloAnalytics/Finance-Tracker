// OneHarbor — Account: password, your data, devices, and deleting the account.
import { accountApi } from '../account-api.js';
import { checkSession } from '../auth.js';
import { isDemoMode } from '../demo/demo-state.js';
import { icon } from '../icons.js';
import { showToast } from '../main.js';
import { saveTextFile } from '../platform.js';
import { escapeHtml } from '../utils/sanitize.js';

const header = `
  <div class="page-header">
    <div>
      <h2 class="page-title">Account</h2>
      <p class="page-subtitle">Your password, your data, and your devices.</p>
    </div>
  </div>`;

/** Disables a form's button while its request runs, and shows any error in the form. */
async function submitting(form: HTMLFormElement, run: () => Promise<void>): Promise<void> {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const error = form.querySelector<HTMLElement>('.form-error');
  if (error) error.hidden = true;
  if (button) button.disabled = true;
  try {
    await run();
  } catch (err) {
    if (error) {
      error.textContent = (err as Error).message || 'Something went wrong. Try again.';
      error.hidden = false;
    }
  } finally {
    if (button) button.disabled = false;
  }
}

export const renderAccount = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  if (isDemoMode()) {
    container.innerHTML = `${header}
      <section class="card">
        <p class="muted">The demo has no account. Create one to change your password, download your data, or delete it.</p>
      </section>`;
    return;
  }

  const session = await checkSession();
  const user = session.user;

  container.innerHTML = `${header}
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Profile</h3></div>
        <dl class="account-facts">
          <dt>Username</dt><dd>${escapeHtml(user?.username ?? '')}</dd>
          <dt>Email</dt><dd>${escapeHtml(user?.email ?? '')}</dd>
        </dl>
      </section>

      <section class="card">
        <div class="card-head"><h3>Change password</h3></div>
        <form id="password-form" class="form" novalidate>
          <div class="form-error" role="alert" hidden></div>
          <div class="form-group">
            <label class="form-label" for="current-password">Current password</label>
            <input type="password" id="current-password" class="form-input" autocomplete="current-password" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="new-password">New password</label>
            <input type="password" id="new-password" class="form-input" autocomplete="new-password" minlength="8" maxlength="128" required>
            <span class="form-hint">At least 8 characters. Your other devices will be signed out.</span>
          </div>
          <div class="form-group">
            <label class="form-label" for="confirm-password">Confirm new password</label>
            <input type="password" id="confirm-password" class="form-input" autocomplete="new-password" required>
          </div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">Change password</button></div>
        </form>
      </section>
    </div>

    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Your data</h3></div>
        <p class="muted">Download everything stored in your account (transactions, budgets, bills, debts, savings goals, advisor chats, groceries, tasks, dishes, meal plans, notes and budget plans) as one JSON file. Pictures and files attached to notes are listed by name but not included.</p>
        <div class="form-actions"><button type="button" class="btn btn-secondary" id="btn-export-all">${icon('download')}Download my data</button></div>
        <p class="form-hint"><a href="/privacy.html">What is stored and who can see it</a></p>
      </section>

      <section class="card">
        <div class="card-head"><h3>Devices</h3></div>
        <p class="muted">Lost a phone, or signed in on a shared computer? Sign out everywhere, this device included.</p>
        <div class="form-actions"><button type="button" class="btn btn-secondary" id="btn-logout-all">${icon('logout')}Sign out everywhere</button></div>
      </section>
    </div>

    <section class="card card-danger">
      <div class="card-head"><h3>Delete account</h3></div>
      <p class="muted">This permanently deletes your account and everything in it. It cannot be undone. Download your data first if you want a copy.</p>
      <form id="delete-form" class="form" novalidate>
        <div class="form-error" role="alert" hidden></div>
        <div class="form-group">
          <label class="form-label" for="delete-password">Password</label>
          <input type="password" id="delete-password" class="form-input" autocomplete="current-password" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="delete-confirm">Type DELETE to confirm</label>
          <input type="text" id="delete-confirm" class="form-input" autocomplete="off" autocapitalize="characters" required>
        </div>
        <div class="form-actions"><button type="submit" class="btn btn-danger">${icon('trash')}Delete my account</button></div>
      </form>
    </section>
  `;

  const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;

  const passwordForm = document.getElementById('password-form') as HTMLFormElement;
  passwordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void submitting(passwordForm, async () => {
      const current = value('current-password');
      const next = value('new-password');
      if (!current) throw new Error('Enter your current password.');
      if (next.length < 8) throw new Error('Your new password must be at least 8 characters.');
      if (next !== value('confirm-password')) throw new Error('The new passwords do not match.');
      await accountApi.changePassword(current, next);
      passwordForm.reset();
      showToast('Password changed. Your other devices are signed out.', 'success');
    });
  });

  const exportButton = document.getElementById('btn-export-all') as HTMLButtonElement;
  exportButton.addEventListener('click', async () => {
    exportButton.disabled = true;
    try {
      const data = await accountApi.exportData();
      const day = data.exported_at.slice(0, 10);
      await saveTextFile(`oneharbor-export-${day}.json`, JSON.stringify(data, null, 2), 'application/json');
      showToast('Your data is downloaded.', 'success');
    } catch (err) {
      showToast((err as Error).message || 'Could not download your data.', 'error');
    } finally {
      exportButton.disabled = false;
    }
  });

  document.getElementById('btn-logout-all')?.addEventListener('click', async () => {
    if (!confirm('Sign out on every device, including this one?')) return;
    try {
      await accountApi.logoutEverywhere();
      window.location.reload();
    } catch (err) {
      showToast((err as Error).message || 'Could not sign out everywhere.', 'error');
    }
  });

  const deleteForm = document.getElementById('delete-form') as HTMLFormElement;
  deleteForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void submitting(deleteForm, async () => {
      const password = value('delete-password');
      if (!password) throw new Error('Enter your password.');
      if (value('delete-confirm').trim().toUpperCase() !== 'DELETE') throw new Error('Type DELETE to confirm.');
      await accountApi.deleteAccount(password);
      window.location.reload();
    });
  });
};
