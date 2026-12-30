import { icon, IconName } from '../icons.js';

interface LandingHandlers {
  onTryDemo: () => void;
  onLogin: (tab?: 'login' | 'register') => void;
}

const FEATURES: { icon: IconName; title: string; desc: string }[] = [
  { icon: 'activity', title: 'Transactions', desc: 'Record income and expenses, search and filter them, and export to CSV.' },
  { icon: 'budget', title: 'Budgets', desc: 'Plan each pay period with its income and bills, cap each category, and track it.' },
  { icon: 'bills', title: 'Bills and shopping', desc: 'See what is due, and record the expense in one tap when you pay.' },
  { icon: 'debts', title: 'Debt payoff', desc: 'Snowball and avalanche plans with time and total interest to be debt-free.' },
  { icon: 'savings', title: 'Savings goals', desc: 'Add to your goals and work out what to set aside each month.' },
  { icon: 'advisor', title: 'Advisor', desc: 'Ask questions and get answers that take your own figures into account.' },
];

export function renderLandingScreen(handlers: LandingHandlers): void {
  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = `
    <div class="welcome">
      <section class="welcome-brand">
        <div class="brand"><img class="brand-logo" src="/oneharbor-logo-horizontal-dark.svg" alt="OneHarbor" width="170" height="32" /></div>
        <div>
          <h1 class="welcome-title">Know where your money goes.</h1>
          <p class="welcome-lede">Income, bills, budgets, debts and savings in pesos, in one place that is yours alone.</p>
          <div class="welcome-cta">
            <button type="button" id="btn-go-register" class="btn btn-mint btn-lg">Create account</button>
            <button type="button" id="btn-go-login" class="btn btn-on-navy btn-lg">Log in</button>
            <button type="button" id="btn-try-demo" class="btn btn-on-navy btn-lg">Try the demo</button>
          </div>
        </div>
        <p class="welcome-foot">The demo uses sample data and needs no account. <a href="/privacy.html">Privacy</a></p>
      </section>
      <section class="welcome-panel">
        <ul class="feature-list">
          ${FEATURES.map((f) => `
            <li>
              <span class="tile">${icon(f.icon, 20)}</span>
              <div>
                <h3>${f.title}</h3>
                <p>${f.desc}</p>
              </div>
            </li>
          `).join('')}
        </ul>
      </section>
    </div>
  `;

  document.getElementById('btn-try-demo')?.addEventListener('click', handlers.onTryDemo);
  document.getElementById('btn-go-register')?.addEventListener('click', () => handlers.onLogin('register'));
  document.getElementById('btn-go-login')?.addEventListener('click', () => handlers.onLogin('login'));
}
