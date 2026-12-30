import { login, register, User } from '../auth.js';

export function renderLoginScreen(onSuccess: (user: User) => void, initialTab: 'login' | 'register' = 'login') {
  const app = document.getElementById('app');
  if (!app) return;

  const hidden = (tab: 'login' | 'register') => (initialTab === tab ? '' : 'hidden');

  app.innerHTML = `
    <div class="welcome">
      <section class="welcome-brand">
        <div class="brand"><img class="brand-logo" src="/oneharbor-logo-horizontal-dark.svg" alt="OneHarbor" width="170" height="32" /></div>
        <div>
          <h1 class="welcome-title">Your money, in order.</h1>
          <p class="welcome-lede">Sign in to see your balances, upcoming bills and goals.</p>
        </div>
        <div><button type="button" id="btn-back-landing" class="btn btn-on-navy btn-sm">Back to start</button></div>
      </section>

      <section class="welcome-panel">
        <div class="auth-card">
          <div class="segmented">
            <button type="button" id="tab-login" class="${initialTab === 'login' ? 'active' : ''}">Log in</button>
            <button type="button" id="tab-register" class="${initialTab === 'register' ? 'active' : ''}">Create account</button>
          </div>

          <form id="login-form" class="form ${hidden('login')}">
            <div class="form-group">
              <label class="form-label" for="login-identifier">Username or email</label>
              <input type="text" id="login-identifier" class="form-input" required autocomplete="username" autocapitalize="none" autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="login-password">Password</label>
              <input type="password" id="login-password" class="form-input" required autocomplete="current-password" />
            </div>
            <p id="login-error" class="form-error hidden" role="alert"></p>
            <button type="submit" class="btn btn-primary btn-lg btn-block" id="login-submit">Log in</button>
          </form>

          <form id="register-form" class="form ${hidden('register')}">
            <div class="form-group">
              <label class="form-label" for="register-username">Username</label>
              <input type="text" id="register-username" class="form-input" required minlength="3" maxlength="50"
                pattern="[A-Za-z0-9_.\\-]+" title="Letters, numbers, underscores, dots or hyphens"
                autocapitalize="none" autocomplete="username" />
            </div>
            <div class="form-group">
              <label class="form-label" for="register-email">Email address</label>
              <input type="email" id="register-email" class="form-input" required autocomplete="email" />
            </div>
            <div class="form-group">
              <label class="form-label" for="register-password">Password</label>
              <input type="password" id="register-password" class="form-input" required minlength="8" autocomplete="new-password" />
              <span class="form-hint">At least 8 characters.</span>
            </div>
            <p id="register-error" class="form-error hidden" role="alert"></p>
            <button type="submit" class="btn btn-primary btn-lg btn-block" id="register-submit">Create account</button>
            <p class="form-hint">Before you sign up, read <a href="/privacy.html" target="_blank" rel="noopener">what is stored and who can see it</a>.</p>
          </form>
        </div>
      </section>
    </div>
  `;

  const tabLogin = document.getElementById('tab-login') as HTMLButtonElement;
  const tabRegister = document.getElementById('tab-register') as HTMLButtonElement;
  const loginForm = document.getElementById('login-form') as HTMLFormElement;
  const registerForm = document.getElementById('register-form') as HTMLFormElement;
  const backLandingBtn = document.getElementById('btn-back-landing') as HTMLButtonElement;

  const showTab = (tab: 'login' | 'register') => {
    const isLogin = tab === 'login';
    tabLogin.classList.toggle('active', isLogin);
    tabRegister.classList.toggle('active', !isLogin);
    loginForm.classList.toggle('hidden', !isLogin);
    registerForm.classList.toggle('hidden', isLogin);
    (document.getElementById(isLogin ? 'login-identifier' : 'register-username') as HTMLInputElement)?.focus();
  };

  tabLogin?.addEventListener('click', () => showTab('login'));
  tabRegister?.addEventListener('click', () => showTab('register'));
  backLandingBtn?.addEventListener('click', () => window.location.reload());

  // ── Login submission ───────────────────────────────────────────────────────
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const passwordInput = document.getElementById('login-password') as HTMLInputElement;
    const submitBtn = document.getElementById('login-submit') as HTMLButtonElement;
    const errorEl = document.getElementById('login-error') as HTMLElement;

    errorEl.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';

    try {
      const identifierInput = document.getElementById('login-identifier') as HTMLInputElement;
      const user = await login(identifierInput.value, passwordInput.value);
      onSuccess(user);
    } catch (err: any) {
      errorEl.textContent = err.message || 'Login failed';
      errorEl.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Log in';
    }
  });

  // ── Register submission ────────────────────────────────────────────────────
  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const usernameInput = document.getElementById('register-username') as HTMLInputElement;
    const emailInput = document.getElementById('register-email') as HTMLInputElement;
    const passwordInput = document.getElementById('register-password') as HTMLInputElement;
    const submitBtn = document.getElementById('register-submit') as HTMLButtonElement;
    const errorEl = document.getElementById('register-error') as HTMLElement;

    errorEl.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating account…';

    try {
      const user = await register(usernameInput.value, emailInput.value, passwordInput.value);
      onSuccess(user);
    } catch (err: any) {
      errorEl.textContent = err.message || 'Registration failed';
      errorEl.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create account';
    }
  });
}
