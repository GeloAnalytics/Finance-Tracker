// Budget periods on screen: their names, and the dialog that sets them. They
// are stored as paydays: none for calendar months, one day for months starting
// on that day, two for a period per payday.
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

/** What one period is called. */
export const periodUnit = (paydays: number[]) => (paydays.length > 1 ? 'pay period' : 'month');

const dayInput = (id: string, label: string, value: number | undefined, placeholder: string) => `
  <div class="form-group" id="${id}-group">
    <label class="form-label" for="${id}" id="${id}-label">${label}</label>
    <input type="number" inputmode="numeric" class="form-input" id="${id}" min="1" max="31" step="1" value="${value ?? ''}" placeholder="${placeholder}">
  </div>
`;

export function openPaydayDialog(current: number[], onSaved: () => void): void {
  document.getElementById('payday-dialog')?.remove();
  const modal = createViewModal({
    title: 'Your budget period',
    form: true,
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="period-kind">Make your money last</label>
        <select class="form-select" id="period-kind">
          <option value="0">A calendar month</option>
          <option value="1">A month from a day I choose</option>
          <option value="2">From each payday to the next</option>
        </select>
      </div>
      ${dayInput('payday-first', 'First payday', current[0], 'For example 15')}
      ${dayInput('payday-second', 'Second payday', current[1], 'For example 30')}
      <p class="form-hint" id="period-hint"></p>
      ${current.length ? '<p class="form-hint">Check your category limits afterwards. If a period then holds two limits for one category, the later one counts.</p>' : ''}
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save</button>
      </div>
    `,
  });
  modal.overlay.id = 'payday-dialog';

  const kind = document.getElementById('period-kind') as HTMLSelectElement;
  const first = document.getElementById('payday-first') as HTMLInputElement;
  const second = document.getElementById('payday-second') as HTMLInputElement;
  const early = 'Paid early for a weekend or holiday? Record it under Salary on the day it arrives and the period starts then.';
  const show = () => {
    const days = Number(kind.value);
    document.getElementById('payday-first-group')!.classList.toggle('hidden', days < 1);
    document.getElementById('payday-second-group')!.classList.toggle('hidden', days < 2);
    document.getElementById('payday-first-label')!.textContent = days === 1 ? 'Starts on day' : 'First payday';
    first.required = days > 0;
    second.required = days > 1;
    const day = Number(first.value);
    const last = day === 1 ? 'the last day of the month' : `day ${day - 1} of the next`;
    document.getElementById('period-hint')!.textContent = days === 0 ? 'From the 1st to the last day of each month.'
      : days === 1 ? `${day >= 1 && day <= 31 ? `Runs from day ${day} to ${last}. ` : ''}Every salary received in between counts together. ${early}`
        : `Each pay is budgeted on its own. When two have to last together, join them on the Budget page. For the end of the month enter 30: shorter months use their last day. ${early}`;
  };
  kind.value = String(current.length);
  kind.addEventListener('change', show);
  first.addEventListener('input', show);
  show();

  modal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const days = [first, second].slice(0, Number(kind.value))
      .map((input) => Number(input.value))
      .sort((a, b) => a - b);
    if (days.some((day) => !Number.isInteger(day) || day < 1 || day > 31)) {
      showToast('Enter a day from 1 to 31', 'error');
      return;
    }
    if (days.length === 2 && (days[0] === days[1] || days[0] > 27)) {
      showToast('Choose two different days, the earlier one no later than the 27th', 'error');
      return;
    }
    try {
      await api.setPaydays(days);
      modal.overlay.remove();
      showToast('Budget period saved', 'success');
      onSaved();
    } catch (err: any) {
      showToast(err.message || 'Failed to save your budget period', 'error');
    }
  });

  modal.open();
  kind.focus();
}
