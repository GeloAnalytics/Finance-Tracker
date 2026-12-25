// @vitest-environment happy-dom
// The Overview as shown: the figures lead, then what to act on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardData } from '../types.js';
import { needsAttention } from '../utils/attention.js';

const getDashboard = vi.hoisted(() => vi.fn());
vi.mock('../api.js', () => ({ api: { getDashboard } }));
import { renderDashboard } from '../views/dashboard.js';

type Changes = Partial<Pick<DashboardData, 'monthly_income' | 'monthly_expenses' | 'monthly_saved' | 'monthly_borrowed' | 'monthly_lent' | 'owed_to_you'>> & { outlook?: Partial<DashboardData['outlook']>; overall?: Partial<DashboardData['overall']>; current?: Partial<DashboardData['current']> };
const summary = ({ outlook, overall, current, ...money }: Changes = {}): DashboardData => ({
  period: { start: '2026-12-15', end: '2026-12-29', paydays: [15, 30], next_payday: '2026-12-30' },
  total_balance: 6000, total_income: 0, total_expenses: 0, total_saved: 0,
  monthly_income: 15000, monthly_borrowed: 0, monthly_lent: 0, monthly_repaid: 0, budget_income: 15000, monthly_expenses: 9000, monthly_saved: 0,
  reserved: { budgets: 0, bills: 0, set_aside: 0, total: 0 }, free_to_spend: 6000,
  due_debts: [], pending_bills_total: 0, pending_bills_count: 0, upcoming_bills: [],
  health_score: null, health_factors: [], month_trend: [], spending_by_category: [], monthly_trend: [],
  owed_to_you: { total: 0, people: 0, late: [] },
  recent_transactions: [], active_debts_total: 0, savings_progress: 0,
  outlook: {
    balance_today: 6000, dated_ahead: null, days_left: 5, due: { total: 0, items: [] }, left: 6000, per_day: 1200, still_expected: 0,
    next: { income: 16000, due: 9000, recorded: 0, kept: 0, left: 7000 },
    debt: { interest_a_month: 0, months_left: 0, costliest: null }, kept: [],
    stages: [{ from: '2026-12-25', to: '2026-12-29', days: 5, left: outlook?.left ?? 6000, per_day: outlook?.per_day ?? 1200 }], ...outlook,
  },
  overall: {
    periods: 6, from: '2026-09-15', to: '2026-12-14', monthly_income: 31000, monthly_spending: 24800, monthly_saved: 0, monthly_borrowed: 0,
    savings_rate: 0.2, everyday_a_day: 500, net_worth: 6000, money_kept: 60000, months_covered: 2.4, debt_share: 0,
    earlier_monthly_spending: null, categories: [], ...overall,
  },
  current: { previous_spending: null, over_limit: [], categories: [], ...current },
  recorded: { since: '2026-09-15', borrowed: 0, categories: [{ name: 'Rent', icon: '', amount: 27000 }] },
  ...money,
});
const titles = (changes?: Changes) => needsAttention(summary(changes)).map((item) => item.title);
const item = (name: string, amount: number, overdue = false, source: 'bill' | 'debt' = 'bill') =>
  ({ source, ref_id: 1, name, date: '2026-12-28', amount, overdue });

// Dates far from today, so the tests do not depend on the day they run.
const kept = (from: string) => [{ name: 'Jan <money>', amount: 4500, from }];
const split = (first: number) => [
  { from: '2098-12-25', to: '2098-12-31', days: 7, left: first, per_day: 200 },
  { from: '2099-01-01', to: '2099-01-14', days: 14, left: 4500, per_day: 321.42 },
];

describe('what needs attention', () => {
  it('is nothing when bills are covered', () => {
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

  it('does not judge by averages or an earlier period', () => {
    const averages = { monthly_spending: 90000, everyday_a_day: 5000, months_covered: 0.1 };
    expect(titles({ overall: averages, current: { previous_spending: 1 }, outlook: { left: 269, per_day: 53.8 } })).toEqual([]);
  });

  it('says when more was spent than came in, and what was borrowed', () => {
    const [first] = needsAttention(summary({ monthly_expenses: 16000, monthly_borrowed: 2500 }));
    expect(first).toMatchObject({
      title: '₱1,000.00 more spent than came in since Dec 15',
      detail: '₱15,000.00 came in and ₱16,000.00 went out. Another ₱2,500.00 was borrowed, which has to be paid back.',
    });
    expect(titles({ monthly_income: 0 }), 'the pay is not recorded yet').toEqual([]);
  });

  it('sends missed debt payments to Debts', () => {
    const [first] = needsAttention(summary({ outlook: { due: { total: 500, items: [item('Card', 500, true, 'debt')] } } }));
    expect(first.href).toBe('#debts');
  });

  it('says when money runs out before the kept money starts', () => {
    expect(titles({ outlook: { left: 3900, kept: kept('2099-01-01'), stages: split(-600) } }))
      .toEqual(['₱600.00 short before Jan 1']);
    expect(titles({ outlook: { left: 5900, kept: kept('2099-01-01'), stages: split(1400) } })).toEqual([]);
  });

  it('asks to withdraw kept money once its day has come, and does not call the records wrong', () => {
    expect(titles({ outlook: { balance_today: -300, left: 4200, kept: kept('2020-01-01') } }))
      .toEqual(['₱4,500.00 in Jan <money> is ready to spend']);
  });

  it('mentions a loan that is late, in words a name cannot break', () => {
    const late = [{ name: 'Ana', amount: 500, due_date: '2026-12-20' }];
    expect(titles({ owed_to_you: { total: 900, people: 2, late } })).toEqual(['Ana was to pay you back ₱500.00 by Dec 20']);
    expect(titles({ owed_to_you: { total: 900, people: 2, late: [...late, { name: 'Ben', amount: 400, due_date: '2026-12-21' }] } }))
      .toEqual(['Ana and Ben are late paying you back ₱900.00']);
  });

  it('stops at four, the most pressing ones', () => {
    const all = titles({
      outlook: { left: -1, due: { total: 1, items: [item('Water', 1, true)] }, next: { income: 1000, due: 3000, recorded: 0, kept: 0, left: -2000 },
        debt: { interest_a_month: 640, months_left: 15, costliest: { name: 'Card', rate: 24 } } },
      monthly_expenses: 17000,
      current: { over_limit: [{ name: 'Food', icon: '', amount: 475, limit: 3000 }] },
    });
    expect(all).toHaveLength(4);
    expect(all[3]).toBe('₱2,000.00 more spent than came in since Dec 15');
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

  it('leads with the money until payday, what is due, the next pay and what is kept so far', async () => {
    getDashboard.mockResolvedValue(summary({ outlook: { left: 4500, per_day: 900, due: { total: 1500, items: [item('Power', 1500)] } } }));
    await renderDashboard();
    expect(cards()).toEqual([
      ['Yours until Dec 30', '₱4,500.00', '₱900.00 a day for 5 days, bills taken out'],
      ['To pay before Dec 30', '₱1,500.00', '1 payment, first Power on Dec 28'],
      ['Next pay, after bills', '₱7,000.00', '₱16,000.00 coming in, ₱9,000.00 due'],
      ['Kept so far', '₱6,000.00', 'Of ₱15,000.00 that came in'],
    ]);
  });

  it('shows totals in the big picture, and no average, comparison or score', async () => {
    getDashboard.mockResolvedValue({ ...summary({ current: { previous_spending: 500 } }), total_income: 93000, health_score: 80 });
    await renderDashboard();
    const big = document.querySelector('#view-big')!.textContent!;
    expect(big).toContain('₱93,000.00');
    expect(big).toContain('Since Sep 15, 2026');
    expect(big).toContain('₱27,000.00');
    expect(document.body.textContent).not.toMatch(/average|usual|than last|a month|Financial health/i);
  });

  it('gives money kept for later its own days', async () => {
    getDashboard.mockResolvedValue({ ...summary({ outlook: { left: 5900, kept: kept('2099-01-01'), stages: split(1400) } }),
      total_saved: 6500, free_to_spend: 2450, reserved: { budgets: 3450, bills: 0, set_aside: 0, total: 3450 } });
    await renderDashboard();
    const page = document.querySelector('#page-container')!;
    const now = document.querySelector('.stat')!.textContent!;
    expect(now).toContain('Yours until Jan 1');
    expect(now).toContain('₱1,400.00');
    expect(now).toContain('₱200.00 a day for 7 days');
    const stages = page.querySelector('[aria-label="Your money until the next payday"]')!.textContent!.replace(/\s+/g, ' ');
    expect(stages).toContain('₱5,900.00');
    expect(stages).toContain('Jan 1 to Jan 14 ₱321.42 a day for 14 days, with Jan <money>');
    expect(page.textContent).toContain('₱4,500.00 of it to spend from Jan 1');
    expect(page.textContent).toContain('Your balance and ₱4,500.00 kept to spend from Jan 1, less ₱3,450.00');
  });

  it('shows money lent out apart from the balance', async () => {
    getDashboard.mockResolvedValue(summary({ monthly_lent: 500, owed_to_you: { total: 900, people: 2, late: [] } }));
    await renderDashboard();
    const card = document.querySelector('.balance-card')!.textContent!;
    expect(card).toContain('₱900.00 lent out, not counted here');
    expect(card).toMatch(/Lent\s*₱500\.00/);
    const big = document.querySelector('#view-big')!.textContent!;
    expect(big).toContain('and ₱900.00 owed to you');
    expect(big).toContain('2 people');
  });

  it('says how much of what was kept is in savings, or that it was overspent', async () => {
    getDashboard.mockResolvedValue(summary({ monthly_saved: 4000 }));
    await renderDashboard();
    expect(cards()[3]).toEqual(['Kept so far', '₱6,000.00', 'Of ₱15,000.00 that came in, ₱4,000.00 put in savings']);
    getDashboard.mockResolvedValue(summary({ monthly_expenses: 16000 }));
    await renderDashboard();
    expect(cards()[3]).toEqual(['Overspent so far', '₱1,000.00', 'More than the ₱15,000.00 that came in']);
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
