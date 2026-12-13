// @vitest-environment happy-dom
// The Budget page against the demo API.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../main.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../main.js';
import { api } from '../api.js';
import { $, fill, submit, text, until } from '../test/dom';
import { renderBudget } from './budget';

describe('the Budget page', () => {
  beforeEach(async () => {
    sessionStorage.clear();
    sessionStorage.setItem('fw_demo_mode', '1');
    (await import('../demo/mock-store')).getDemoData().sections = {};
    document.body.innerHTML = '<div id="page-container"></div><div id="toast-container"></div>';
    vi.mocked(showToast).mockClear();
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  const stats = () => [...document.querySelectorAll('#plan-stats .stat-label')].map(text);
  const open = async () => {
    await renderBudget();
    await until(() => expect(stats()).toContain('Coming in'));
  };

  it('puts income, bills and limits on one page', async () => {
    await open();
    expect(stats()).toHaveLength(4);
    expect(text($('#plan-income'))).toContain('Money coming in');
    expect(text($('#plan-bills'))).toContain('Bills & debts due');
    expect(document.querySelectorAll('#budget-list .meter').length).toBeGreaterThan(0);
    expect(text($('#budget-when'))).toBe('This month');
  });

  it('plans a month ahead with a typed salary and filled-in limits', async () => {
    await open();
    $<HTMLButtonElement>('#btn-next-month').click();
    await until(() => expect(text($('#budget-when'))).toBe('Coming up'));
    fill($('#income-form [name="name"]'), 'Side job <b>');
    fill($('#income-form [name="amount"]'), '4200');
    submit($<HTMLFormElement>('#income-form'));
    await until(() => expect(text($('#plan-income'))).toContain('Side job <b>'));
    expect($('#plan-income').querySelector('b')).toBeNull();

    $<HTMLButtonElement>('#btn-fill-budget').click();
    await until(() => expect(vi.mocked(showToast).mock.calls.at(-1)?.[0]).toMatch(/Copied \d+ limit/));
    await until(() => expect(document.querySelectorAll('#budget-list .meter').length).toBeGreaterThan(0));
  });

  it('lets a bill be left out and counted again', async () => {
    await api.createBill({ item_type: 'bill', name: 'Fibre', amount: 1700, due_date: (await api.getBudgets()).period.end });
    await open();
    const button = () => $<HTMLButtonElement>('#plan-bills [aria-label$="Fibre"]');
    await until(() => expect(button().textContent).toBe('Leave out'));
    button().click();
    await until(() => expect(button().textContent).toBe('Count it'));
  });

  it('shows both pay periods of a month and moves between them', async () => {
    await api.setPaydays([15, 30]);
    try {
      await open();
      const periods = () => [...document.querySelectorAll<HTMLButtonElement>('.plan-period')];
      await until(() => expect(periods()).toHaveLength(2));
      const other = periods().find((p) => p.getAttribute('aria-current') !== 'true')!;
      const date = other.dataset.date;
      other.click();
      await until(() => expect(periods().find((p) => p.getAttribute('aria-current') === 'true')?.dataset.date).toBe(date));
    } finally {
      await api.setPaydays([]);
    }
  });
});
