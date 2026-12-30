import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/plus-jakarta-sans';
import { initRouter, lazyPage, prefetchPages, registerRoute } from './router.js';
import { MODULE_ROUTES } from './modules/registry-routes.js';
import { renderLoginScreen } from './views/login.js';
import { renderLandingScreen } from './views/landing.js';
import { checkSession, logout, User } from './auth.js';
import { initCalculator } from './calculator.js';
import { isDemoMode, enterDemoMode, exitDemoMode } from './demo/demo-state.js';
import { escapeHtml } from './utils/sanitize.js';
import { setupNativeShell } from './platform.js';
import { watchForBrowserErrors } from './error-report.js';
import { watchForUpdates } from './update-notice.js';
import { hydrateIcons, icon, IconName } from './icons.js';

// Global Toast utility
export const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const icons: Record<string, IconName> = { success: 'check', error: 'close', info: 'info' };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `${icon(icons[type])}<span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  // Errors stay a little longer.
  setTimeout(() => toast.remove(), type === 'error' ? 5000 : 3500);
};

watchForBrowserErrors();

// Register Routes. Each page's code (and libraries such as the chart on the
// dashboard) downloads the first time the page opens, not with the first screen.
registerRoute('dashboard', lazyPage(() => import('./views/dashboard.js').then((m) => m.renderDashboard)));
registerRoute('transactions', lazyPage(() => import('./views/transactions.js').then((m) => m.renderTransactions)));
registerRoute('budget', lazyPage(() => import('./views/budget.js').then((m) => m.renderBudget)));
registerRoute('debts', lazyPage(() => import('./views/debts.js').then((m) => m.renderDebts)));
registerRoute('savings', lazyPage(() => import('./views/savings.js').then((m) => m.renderSavings)));
registerRoute('advisor', lazyPage(() => import('./views/advisor.js').then((m) => m.renderAdvisor)));
registerRoute('bills', lazyPage(() => import('./views/bills.js').then((m) => m.renderBills)));
registerRoute('wallets', lazyPage(() => import('./views/wallets.js').then((m) => m.renderWallets)));
registerRoute('account', lazyPage(() => import('./views/account.js').then((m) => m.renderAccount)));
for (const { route, load } of MODULE_ROUTES) registerRoute(route, lazyPage(load));

const MORE_PAGES = ['bills', 'debts', 'savings', 'wallets', 'advisor', 'account', ...MODULE_ROUTES.map((m) => m.route)];

// The bottom tab bar's "More" sheet.
const setupMoreSheet = () => {
  const sheet = document.getElementById('more-sheet');
  const tab = document.getElementById('tab-more');
  if (!sheet || !tab) return;
  const close = () => sheet.classList.add('hidden');
  tab.addEventListener('click', () => sheet.classList.remove('hidden'));
  sheet.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target === sheet || target.closest('[data-close-sheet], a')) close();
  });

  const highlight = () => tab.classList.toggle('active', MORE_PAGES.includes(window.location.hash.slice(1).split('?')[0]));
  window.addEventListener('hashchange', highlight);
  highlight();
};

const setupLogout = (demo: boolean, user?: User) => {
  document.querySelectorAll('[data-logout-label]').forEach((label) => {
    label.textContent = demo ? 'Exit demo' : 'Log out';
  });
  document.querySelectorAll('[data-logout]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (demo) {
        exitDemoMode();
      } else {
        await logout();
      }
      window.location.reload();
    });
  });

  const userBadge = document.getElementById('sidebar-user-badge');
  if (userBadge) {
    if (demo) {
      userBadge.innerHTML = '<strong>Demo mode</strong><small>Sample data only</small>';
    } else if (user) {
      userBadge.innerHTML = `<strong>${escapeHtml(user.username)}</strong><small>${escapeHtml(user.email)}</small>`;
    }
  }
};

// Injects a persistent "you're in the demo" banner into the app shell. Placed
// inside #main-content (not #page-container), so it survives route changes —
// the router only ever rewrites #page-container's innerHTML.
const injectDemoBanner = () => {
  const mainContent = document.getElementById('main-content');
  if (!mainContent || document.getElementById('demo-banner')) return;
  mainContent.insertAdjacentHTML('afterbegin', `
    <div id="demo-banner" class="demo-banner">
      <span><strong>Demo mode.</strong> Sample data, nothing is saved to an account.</span>
      <button type="button" id="btn-exit-demo-banner" class="btn btn-secondary btn-sm">Exit demo</button>
    </div>
  `);
  document.getElementById('btn-exit-demo-banner')?.addEventListener('click', () => {
    exitDemoMode();
    window.location.reload();
  });
};

// Initialize Application — gated behind an authenticated session (or demo mode)
document.addEventListener('DOMContentLoaded', async () => {
  const app = document.getElementById('app');
  const appShellHTML = app?.innerHTML || '';
  // Hide the empty shell while the session is being checked.
  if (app) app.innerHTML = '';
  void setupNativeShell();
  void watchForUpdates();

  const startApp = (demo: boolean, user?: User) => {
    if (app) app.innerHTML = appShellHTML;
    hydrateIcons();
    setupMoreSheet();
    setupLogout(demo, user);
    initCalculator();
    initRouter();
    prefetchPages();
    if (demo) injectDemoBanner();
  };

  const showLanding = () => {
    renderLandingScreen({
      onTryDemo: () => {
        enterDemoMode();
        startApp(true);
      },
      onLogin: (tab) => renderLoginScreen((user) => {
        startApp(false, user);
      }, tab),
    });
  };

  if (isDemoMode()) {
    startApp(true);
    return;
  }

  const session = await checkSession();
  if (session.authenticated) {
    startApp(false, session.user);
  } else {
    showLanding();
  }
});
