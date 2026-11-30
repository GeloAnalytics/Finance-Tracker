import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, dateRange, dueState, formatDate, todayString } from './date';
import { csvText, transactionsToCsv } from './csv';
import { calculatePayoff } from './payoff';
import { getApiBase, usesBearerToken } from '../config';

describe('calendar dates', () => {
  it('reads "today" from local time, not UTC', () => {
    expect(todayString(new Date(2026, 10, 30, 0, 30))).toBe('2026-11-30');
    expect(todayString(new Date(2026, 10, 30, 23, 30))).toBe('2026-11-30');
  });

  it('starts "this month" on the 1st', () => {
    expect(dateRange('current_month', '2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(dateRange('last_30', '2026-03-01')).toEqual({ from: '2026-01-30', to: '2026-03-01' });
  });

  it('formats a stored date as the same day', () => {
    expect(formatDate('2026-11-30')).toBe('Nov 30, 2026');
    expect(formatDate(null)).toBe('—');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('treats something due today as due soon, not overdue', () => {
    expect(dueState('2026-11-30', '2026-11-30')).toBe('soon');
    expect(dueState('2026-11-29', '2026-11-30')).toBe('overdue');
    expect(dueState('2026-12-07', '2026-11-30')).toBe('soon');
    expect(dueState('2026-12-08', '2026-11-30')).toBeNull();
    expect(dueState(null)).toBeNull();
  });
});

describe('CSV export', () => {
  it('neutralizes spreadsheet formulas and escapes quotes', () => {
    expect(csvText('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvText('Lunch "treat"')).toBe('"Lunch ""treat"""');
    const csv = transactionsToCsv([
      { id: 1, type: 'expense', amount: 5, category_id: null, description: '@x', date: '2026-11-30' },
    ]);
    expect(csv.startsWith('﻿ID,Date')).toBe(true);
    expect(csv).toContain('1,2026-11-30,expense,"Uncategorized","\'@x",5.00');
  });
});

describe('demo payoff plan', () => {
  it('matches the server: freed minimums roll over and impossible plans are flagged', () => {
    const rolled = calculatePayoff(
      [
        { name: 'small', balance: 1000, annualRate: 0, minPayment: 500 },
        { name: 'big', balance: 10000, annualRate: 0, minPayment: 500 },
      ],
      'snowball',
    );
    expect(rolled.total_months).toBe(11);
    expect(calculatePayoff([{ name: 'x', balance: 100000, annualRate: 36, minPayment: 1000 }], 'snowball').payable).toBe(false);
  });
});

describe('session transport', () => {
  // The APK build sets a server address for the whole job; these tests start without one.
  beforeEach(() => {
    vi.stubEnv('VITE_API_ORIGIN', '');
    vi.stubEnv('VITE_API_URL', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('relies on the cookie when the API is same-origin', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example', hostname: 'app.example' } });
    expect(getApiBase()).toBe('/api');
    expect(usesBearerToken()).toBe(false);
    expect(usesBearerToken('https://app.example/api')).toBe(false);
  });

  it('keeps a bearer token when the API is on another origin', () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example', hostname: 'app.example' } });
    expect(usesBearerToken('https://api.example/api')).toBe(true);
  });
});
