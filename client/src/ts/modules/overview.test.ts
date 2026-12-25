// @vitest-environment happy-dom
// The Overview as shown: the figures lead, then what to act on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardData } from '../types.js';
import { needsAttention } from '../utils/attention.js';

const getDashboard = vi.hoisted(() => vi.fn());
vi.mock('../api.js', () => ({ api: { getDashboard } }));
// happy-dom has no canvas to draw on.
vi.mock('chart.js', () => {
  class Chart { static register() {} destroy() {} }
  return { Chart, BarController: {}, BarElement: {}, CategoryScale: {}, Legend: {}, LinearScale: {}, Tooltip: {} };
});
import { renderDashboard } from '../views/dashboard.js';

type Changes = { outlook?: Partial<DashboardData['outlook']>; overall?: Partial<DashboardData['overall']>; current?: Partial<DashboardData['current']> };
const summary = ({ outlook, overall, current }: Changes = {}): DashboardData => ({
  period: { start: '2026-12-15', end: '2026-12-29', paydays: [15, 30], next_payday: '2026-12-30' },
  total_balance: 6000, total_income: 0, total_expenses: 0, total_saved: 0,
  monthly_income: 15000, monthly_borrowed: 0, budget_income: 15000, monthly_expenses: 9000, monthly_saved: 0,
  reserved: { budgets: 0, bills: 0, set_aside: 0, total: 0 }, free_to_spend: 6000,
  due_debts: [], pending_bills_total: 0, pending_bills_count: 0, upcoming_bills: [],
  health_score: null, health_factors: [], month_trend: [], spending_by_category: [], monthly_trend: [],
  recent_transactions: [], active_debts_total: 0, savings_progress: 0,
  outlook: {
    balance_today: 6000, dated_ahead: null, days_left: 5, due: { total: 0, items: [] }, left: 6000, per_day: 1200, still_expected: 0,
    next: { income: 16000, due: 9000, recorded: 0, left: 7000 },
    debt: { interest_a_month: 0, months_left: 0, costliest: null }, ...outlook,
  },
  overall: {
    periods: 6, from: '2026-09-15', to: '2026-12-14', monthly_income: 31000, monthly_spending: 24800, monthly_saved: 0, monthly_borrowed: 0,
    savings_rate: 0.2, everyday_a_day: 500, net_worth: 6000, money_kept: 60000, months_covered: 2.4, debt_share: 0,
    earlier_monthly_spending: null, categories: [], ...overall,
  },
  current: { previous_spending: null, over_limit: [], categories: [], ...current },
});
const titles = (changes?: Changes) => needsAttention(summary(changes)).map((item) => item.title);
const item = (name: string, amount: number, overdue = false, source: 'bill' | 'debt' = 'bill') =>
  ({ source, ref_id: 1, name, date: '2026-12-28', amount, overdue });

describe('what needs attention', () => {
  it('is nothing when bills are covered and the usual pace fits', () => {
    expect(titles()).toEqual([]);
  });

  it('puts being short first, then what is past due', () => {
    expect(titles({ outlook: { left: -900, per_day: 0, due: { total: 2000, items: [item('Water', 700, true), item('Power', 1300)] } } }))
      .toEqual(['₱900.00 short before Dec 30', '1 payment past due, ₱700.00']);
  });

  it('is calmer when pay still to come in covers the gap', () => {
    const [first] = needsAttention(summary({ outlook: { left: -900, still_expected: 15000 } }));
    expect(first).toMatchObject({ tone: 'warn', detail: 'The ₱15,000.00 still expected covers it once it comes in.' });
  });

  it('asks about the records when they go below zero, naming pay dated ahead', () => {
    const below = { balance_today: -300, left: -300 };
    const [first, ...rest] = needsAttention(summary({ outlook: { ...below, dated_ahead: { amount: 12000, date: '2026-12-30' } } }));
    expect(first).toMatchObject({ title: 'Your records come to −₱300.00 today', href: '#transactions' });
    expect(first.detail).toContain('₱12,000.00 of income is dated Dec 30');
    expect(rest).toEqual([]);
  });

  it('gives a daily figure only when the usual pace would not fit', () => {
    expect(titles({ outlook: { left: 269, per_day: 53.8 } })).toEqual(['Keep to ₱53.80 a day until Dec 30']);
  });

  it('sends missed debt payments to Debts', () => {
    const [first] = needsAttention(summary({ outlook: { due: { total: 500, items: [item('Card', 500, true, 'debt')] } } }));
    expect(first.href).toBe('#debts');
  });

  it('stops at four, the most pressing ones', () => {
    const all = titles({
      outlook: { left: -1, due: { total: 1, items: [item('Water', 1, true)] }, next: { income: 1000, due: 3000, recorded: 0, left: -2000 },
        debt: { interest_a_month: 640, months_left: 15, costliest: { name: 'Card', rate: 24 } } },
      overall: { monthly_spending: 33000, months_covered: 0.1 },
      current: { over_limit: [{ name: 'Food', icon: '', amount: 475, limit: 3000 }] },
    });
    expect(all).toHaveLength(4);
    expect(all[3]).toBe('Spending runs ₱2,000.00 a month past your income');
  });
});

describe('the Overview page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 25) });
    document.body.innerHTML = '<div id="page-container"></div>';
  });
  afterEach(() => { vi.useRealTimers(); });
  const cards = () => [...document.querySelectorAll('#view-now .stat')].map((card) =>
    ['.stat-label', '.stat-value', '.stat-note'].map((part) => card.querySelector(part)!.textContent!.trim()));

  it('leads with the money until payday, what is due, the next pay and what is kept', async () => {
    getDashboard.mockResolvedValue(summary({ outlook: { left: 4500, per_day: 900, due: { total: 1500, items: [item('Power', 1500)] } } }));
    await renderDashboard();
    expect(cards()).toEqual([
      ['Yours until Dec 30', '₱4,500.00', '₱900.00 a day for 5 days, bills taken out'],
      ['To pay before Dec 30', '₱1,500.00', '1 payment, first Power on Dec 28'],
      ['Next pay, after bills', '₱7,000.00', '₱16,000.00 coming in, ₱9,000.00 due'],
      ['Kept a month', '₱6,200.00', '20% of your income, on average'],
    ]);
  });

  it('shows the balance as of today, with later entries beside it', async () => {
    getDashboard.mockResolvedValue({ ...summary({ outlook: { balance_today: 2000 } }), total_balance: 9000 });
    await renderDashboard();
    expect(document.querySelector('.balance-figure')!.textContent).toBe('₱2,000.00');
    expect(document.querySelector('.balance-card')!.textContent).toContain('₱9,000.00 with entries dated after today');
  });

  it('says under free to spend what is still going to come out of it', async () => {
    getDashboard.mockResolvedValue(summary({ outlook: { left: -900, due: { total: 6900, items: [item('Rent', 6900)] } } }));
    await renderDashboard();
    const card = document.querySelector('[aria-label="Free to spend"]')!;
    expect(card.querySelector('p')!.textContent).toContain('Another ₱6,900.00 falls due before Dec 30');
    expect(card.querySelector('.stat-value')!.classList.contains('positive')).toBe(false);
  });

  it('shows a shortfall and unsafe names as text', async () => {
    getDashboard.mockResolvedValue(summary({ outlook: { left: -900, per_day: 0, due: { total: 2000, items: [item('<img src=x>', 2000, true)] } } }));
    await renderDashboard();
    expect(cards()[0].slice(0, 2)).toEqual(['Short before Dec 30', '₱900.00']);
    expect(document.querySelector('#page-container img')).toBeNull();
  });
});
