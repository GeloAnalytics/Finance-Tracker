// Pay periods on screen: their names, and the dialog that sets the paydays.
import { api } from '../api.js';
import { showToast } from '../main.js';
import type { PayPeriod } from '../types.js';
import { formatDate, parseDate } from './date.js';
import { createViewModal } from './view-modal.js';

/** "December 2026" by the calendar, "Nov 30 – Dec 14" by pay. */
export function periodLabel(period: PayPeriod): string {
  if (!period.paydays.length) {
    return parseDate(period.start).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  const short = { month: 'short', day: 'numeric' } as const;
  return `${formatDate(period.start, short)} – ${formatDate(period.end, short)}`;
}

const dayInput = (id: string, label: string, value: number | undefined, placeholder: string) => `
  <div class="form-group">
    <label class="form-label" for="${id}">${label}</label>
    <input type="number" inputmode="numeric" class="form-input" id="${id}" min="1" max="31" step="1" value="${value ?? ''}" placeholder="${placeholder}">
  </div>
`;

export function openPaydayDialog(current: number[], onSaved: () => void): void {
  document.getElementById('payday-dialog')?.remove();
  const modal = createViewModal({
    title: 'Your paydays',
    form: true,
    bodyHtml: `
      <p class="muted">Enter the days of the month you are paid. Income, spending and budget limits then run from one payday to the next.</p>
      ${dayInput('payday-first', 'First payday', current[0], 'For example 15')}
      ${dayInput('payday-second', 'Second payday (if paid twice a month)', current[1], 'For example 30')}
      <p class="form-hint">For the end of the month enter 30: shorter months use their last day. Paid early for a weekend or holiday? Record it under Salary on the day it arrives and the period starts then. Leave both empty to go by calendar months.</p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save paydays</button>
      </div>
    `,
  });
  modal.overlay.id = 'payday-dialog';

  modal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const days = ['payday-first', 'payday-second']
      .map((id) => (document.getElementById(id) as HTMLInputElement).value.trim())
      .filter(Boolean)
      .map(Number)
      .sort((a, b) => a - b);
    if (days.some((day) => !Number.isInteger(day) || day < 1 || day > 31)) {
      showToast('A payday is a day from 1 to 31', 'error');
      return;
    }
    if (days.length === 2 && (days[0] === days[1] || days[0] > 27)) {
      showToast('Choose two different days, the earlier one no later than the 27th', 'error');
      return;
    }
    try {
      await api.setPaydays(days);
      modal.overlay.remove();
      showToast(days.length ? 'Paydays saved' : 'Now going by calendar months', 'success');
      onSaved();
    } catch (err: any) {
      showToast(err.message || 'Failed to save your paydays', 'error');
    }
  });

  modal.open();
  document.getElementById('payday-first')?.focus();
}
