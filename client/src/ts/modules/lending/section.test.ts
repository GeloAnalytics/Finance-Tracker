// @vitest-environment happy-dom
// Money lent, from the Debts and Transactions pages, on the demo data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../main.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../../main.js';
import { mockApi } from '../../demo/mock-api';
import { $, $$, setupDemoPage, submit, text, until } from '../../test/dom';
import { renderDebts } from '../../views/debts';
import { renderTransactions } from '../../views/transactions';

const toast = vi.mocked(showToast);
const input = (id: string) => $<HTMLInputElement>(`#${id}`);
const row = (name: string) => $$('#lending-list .meter').find((r) => text($('.row-title', r)).startsWith(name))!;
const press = (name: string, action: string) => $<HTMLButtonElement>(`[data-action="${action}"]`, row(name)).click();
const save = () => submit($('#lending-modal form'));
const choose = (id: string, value: string) => {
  const select = $<HTMLSelectElement>(`#${id}`);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};
const balance = async () => (await mockApi.getDashboard()).total_balance;

beforeEach(() => {
  setupDemoPage();
  toast.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('owed to you, on the Debts page', () => {
  beforeEach(async () => {
    await renderDebts();
    await until(() => expect(row('Ana')).toBeTruthy());
  });

  it('lends money, takes part of it back, and settles the rest', async () => {
    const before = await balance();
    const name = '<b>Ben</b>';
    $<HTMLButtonElement>('#btn-lend').click();
    input('loan-name').value = name;
    input('loan-amount').value = '1000';
    save();
    await until(() => expect(row(name)).toBeTruthy());
    expect(document.querySelector('#lending-list b')).toBeNull();
    expect(await balance()).toBe(before - 1000);
    expect(text($('#lending-total'))).toBe('₱2,500.00');

    press(name, 'repay');
    expect(input('loan-amount').value).toBe('1000');
    input('loan-amount').value = '400';
    save();
    await until(() => expect(text(row(name))).toContain('₱400.00 paid back'));
    expect(toast).toHaveBeenLastCalledWith(`Saved. ${name} still owes you ₱600.00`, 'success');
    expect(await balance()).toBe(before - 600);

    press(name, 'edit');
    input('loan-forgiven').checked = true;
    save();
    await until(() => expect(text($('#lending-list details'))).toContain('Let go'));
    expect(await balance(), 'letting it go moves no money').toBe(before - 600);
  });

  it('lists money lent before the records without touching the balance', async () => {
    const before = await balance();
    $<HTMLButtonElement>('#btn-lend').click();
    input('loan-name').value = 'ana';
    input('loan-amount').value = '500';
    input('loan-record').checked = false;
    save();
    await until(() => expect(text(row('Ana'))).toContain('Lent ₱2,000.00'));
    expect(await balance()).toBe(before);
  });
});

describe('the transaction form', () => {
  beforeEach(async () => {
    await renderTransactions();
    $<HTMLButtonElement>('#btn-new-tx').click();
  });

  it('asks who, and needs no category or description', async () => {
    choose('tx-type', 'lent');
    await until(() => expect(text($('#tx-loan'))).toContain('Ana (owes ₱1,500.00)'));
    expect($('#tx-category-group').classList.contains('hidden')).toBe(true);
    expect($<HTMLSelectElement>('#tx-category').required).toBe(false);
    expect(input('tx-loan-name').required).toBe(false);
    choose('tx-loan', 'new');
    expect(input('tx-loan-name').required).toBe(true);
    input('tx-loan-name').value = 'Cara';
    input('tx-amount').value = '250';
    submit($('#tx-form'));
    await until(() => expect(text($('#tx-list'))).toContain('Lent to Cara'));
    expect(text($('#tx-list'))).toContain('Money lent');
  });

  it('offers only people who owe something when paid back', async () => {
    choose('tx-type', 'repaid');
    await until(() => expect(text($('#tx-loan'))).toContain('Ana'));
    expect(text($('#tx-loan'))).not.toContain('Someone new');
    choose('tx-loan', '1');
    input('tx-amount').value = '9999';
    submit($('#tx-form'));
    await until(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('only owes you ₱1,500.00'), 'error'));
    choose('tx-type', 'expense');
    expect($('#tx-loan-group').classList.contains('hidden')).toBe(true);
    expect($<HTMLSelectElement>('#tx-loan').required).toBe(false);
    expect($<HTMLSelectElement>('#tx-category').required).toBe(true);
  });
});
