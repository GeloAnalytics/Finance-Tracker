// "Owed to you" on the Debts page: money lent to other people, until it is
// paid back or let go.
import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { icon } from '../../icons.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { peso } from '../../utils/format.js';
import { dueState, formatDate, todayString } from '../../utils/date.js';
import { createViewModal } from '../../utils/view-modal.js';
import { fillWalletSelect, walletField, walletValue } from '../../utils/wallet-select.js';
import type { Loan } from './types.js';

export const lendingCard = () => `
  <section class="card" id="lending-card" aria-label="Owed to you">
    <div class="card-head">
      <h3>Owed to you <span class="muted" id="lending-total"></span></h3>
      <button type="button" class="btn btn-secondary btn-sm" id="btn-lend">${icon('add', 16)}Lend money</button>
    </div>
    <div id="lending-list"><div class="empty-state">Loading…</div></div>
  </section>
`;

const dateField = (id: string, label: string, value: string, required = false) => `
  <div class="form-group">
    <label class="form-label" for="${id}">${label}</label>
    <input type="date" class="form-input" id="${id}" value="${value}" ${required ? 'required' : ''}>
  </div>`;
const amountField = (id: string, label: string, value = '', max = '') => `
  <div class="form-group">
    <label class="form-label" for="${id}">${label}</label>
    <input type="number" inputmode="decimal" class="form-input" id="${id}" step="0.01" min="0.01" ${max ? `max="${max}"` : ''} value="${value}" placeholder="0.00" required>
  </div>`;
const nameField = (value = '') => `
  <div class="form-group">
    <label class="form-label" for="loan-name">Who</label>
    <input type="text" class="form-input" id="loan-name" maxlength="100" placeholder="e.g. Ana" value="${escapeHtml(value)}" required>
  </div>`;

function loanRow(loan: Loan): string {
  const state = loan.owed > 0 ? dueState(loan.due_date) : null;
  const done = loan.lent > 0 ? Math.min(100, (loan.repaid / loan.lent) * 100) : 0;
  const button = (action: string, label: string, style = 'btn-secondary') =>
    `<button type="button" class="btn ${style} btn-sm" data-loan="${loan.id}" data-action="${action}">${label}</button>`;
  return `
    <div class="meter">
      <div class="meter-head">
        <div>
          <div class="row-title">${escapeHtml(loan.name)}
            ${loan.forgiven ? '<span class="badge">Let go</span>' : loan.owed === 0 ? '<span class="badge badge-positive">Paid back</span>' : ''}</div>
          <div class="row-meta">
            <span>Lent ${peso(loan.lent)}</span>
            ${loan.repaid > 0 ? `<span>${peso(loan.repaid)} paid back</span>` : ''}
            ${loan.due_date && loan.owed > 0 ? `<span>Pays by ${formatDate(loan.due_date, { month: 'short', day: 'numeric' })}</span>` : ''}
            ${state === 'overdue' ? '<span class="badge badge-warning">Late</span>' : state === 'soon' ? '<span class="badge badge-warning">Due soon</span>' : ''}
          </div>
        </div>
        <div class="row-end">
          ${loan.owed > 0 ? `<span class="stat-value">${peso(loan.owed)}</span>${button('repay', 'Got paid', 'btn-primary')}` : ''}
          ${loan.forgiven ? '' : button('lend', loan.owed > 0 ? 'Lend more' : 'Lend again')}
          <button type="button" class="icon-btn" data-loan="${loan.id}" data-action="edit" aria-label="Edit ${escapeHtml(loan.name)}" title="Edit">${icon('edit')}</button>
          <button type="button" class="icon-btn danger" data-loan="${loan.id}" data-action="remove" aria-label="Remove ${escapeHtml(loan.name)}" title="Remove">${icon('trash')}</button>
        </div>
      </div>
      ${loan.repaid > 0 ? `<div class="progress"><span class="good" style="width: ${done}%;"></span></div>` : ''}
    </div>
  `;
}

/** Wires the card once it is on the page. */
export function mountLending(): void {
  let loans: Loan[] = [];
  document.getElementById('lending-modal')?.remove();
  const modal = createViewModal({ title: 'Lend money', bodyHtml: '', form: true });
  modal.overlay.id = 'lending-modal';
  const field = (id: string) => modal.body.querySelector<HTMLInputElement>(`#${id}`)!;
  let save: () => Promise<string> = async () => '';

  const load = async () => {
    const list = document.getElementById('lending-list');
    if (!list) return;
    try {
      const { data, total_owed: total } = await api.getLoans();
      loans = data;
      document.getElementById('lending-total')!.textContent = total > 0 ? peso(total) : '';
      const open = loans.filter((loan) => loan.owed > 0);
      const closed = loans.filter((loan) => loan.owed === 0);
      list.innerHTML = (open.map(loanRow).join('')
        || '<div class="empty-state">Nobody owes you anything. When you lend money, add it here so your balance stays right.</div>')
        + (closed.length ? `<details class="settled"><summary>Settled (${closed.length})</summary>${closed.map(loanRow).join('')}</details>` : '');
    } catch {
      list.innerHTML = '<div class="empty-state">Could not load the money you lent.</div>';
    }
  };

  const show = (title: string, html: string, action: string, onSave: () => Promise<string>) => {
    modal.setTitle(title);
    modal.body.innerHTML = `${html}
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary" data-save>${action}</button>
      </div>`;
    save = onSave;
    const wallet = modal.body.querySelector<HTMLSelectElement>('#loan-wallet');
    if (wallet) void fillWalletSelect(wallet);
    modal.open();
    modal.body.querySelector<HTMLInputElement>('input')?.focus();
  };
  const wallet = () => walletValue(modal.body.querySelector<HTMLSelectElement>('#loan-wallet')!);

  const lendForm = (loan?: Loan) => {
    show(loan ? `Lend to ${loan.name}` : 'Lend money', `
      ${loan ? '' : nameField()}
      <div class="form-row">
        ${amountField('loan-amount', 'Amount (₱)')}
        ${dateField('loan-date', 'Date you gave it', todayString(), true)}
      </div>
      ${loan?.owed ? '' : dateField('loan-due', 'They pay by (optional)', '')}
      ${walletField('loan-wallet', 'Taken from')}
      ${loan ? '' : `<div class="form-group">
        <label class="check-line"><input type="checkbox" id="loan-record" checked><span>Take it out of my balance</span></label>
        <span class="form-hint">Untick only if you gave it before you started using this tracker.</span>
      </div>`}
      <span class="form-hint">Not counted as spending.</span>
    `, 'Save', async () => {
      const amount = Number(field('loan-amount').value);
      const due = field('loan-due')?.value || null;
      const name = loan?.name ?? field('loan-name').value.trim();
      if (!loan && !field('loan-record').checked) {
        await api.addUntrackedLoan({ name, amount, due_date: due });
        return `Added. ${name} owes you ${peso(amount)} more`;
      }
      await api.createTransaction({
        type: 'lent', amount, category_id: null, date: field('loan-date').value, wallet_id: wallet(),
        ...(loan ? { loan_id: loan.id } : { new_loan: { name, due_date: due } }),
      });
      if (loan && due) await api.updateLoan(loan.id, { due_date: due });
      return 'Saved, and taken out of your balance';
    });
  };

  const repayForm = (loan: Loan) => show(`${loan.name} paid you back`, `
    <div class="form-row">
      ${amountField('loan-amount', 'Amount (₱)', String(loan.owed), String(loan.owed))}
      ${dateField('loan-date', 'Date you got it', todayString(), true)}
    </div>
    ${walletField('loan-wallet', 'Put into')}
    <span class="form-hint">Goes back into your balance. Not counted as income.</span>
  `, 'Save', async () => {
    const amount = Number(field('loan-amount').value);
    await api.createTransaction({
      type: 'repaid', amount, category_id: null, date: field('loan-date').value, wallet_id: wallet(), loan_id: loan.id,
    });
    const left = Math.round((loan.owed - amount) * 100) / 100;
    return left > 0 ? `Saved. ${loan.name} still owes you ${peso(left)}` : `Saved. ${loan.name} has paid you back in full`;
  });

  const editForm = (loan: Loan) => show(`Edit: ${loan.name}`, `
    ${nameField(loan.name)}
    ${dateField('loan-due', 'They pay by (optional)', loan.due_date ?? '')}
    ${loan.untracked > 0 ? `<div class="form-group">
      <label class="form-label" for="loan-untracked">Lent before you used this tracker (₱)</label>
      <input type="number" inputmode="decimal" class="form-input" id="loan-untracked" step="0.01" min="0" value="${loan.untracked}" required>
    </div>` : ''}
    <div class="form-group">
      <label class="check-line"><input type="checkbox" id="loan-forgiven" ${loan.forgiven ? 'checked' : ''}><span>I don’t expect the rest back</span></label>
      <span class="form-hint">Stops counting it as owed to you. Your balance does not change, and you can untick it later.</span>
    </div>
  `, 'Save', async () => {
    await api.updateLoan(loan.id, {
      name: field('loan-name').value.trim(),
      due_date: field('loan-due').value || null,
      forgiven: field('loan-forgiven').checked,
      ...(loan.untracked > 0 ? { untracked: Number(field('loan-untracked').value) } : {}),
    });
    return 'Saved';
  });

  modal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = modal.body.querySelector<HTMLButtonElement>('[data-save]')!;
    button.disabled = true;
    try {
      const message = await save();
      modal.close();
      showToast(message, 'success');
      await load();
    } catch (err: any) {
      showToast(err.message || 'Could not save it', 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('btn-lend')!.addEventListener('click', () => lendForm());
  document.getElementById('lending-list')!.addEventListener('click', async (e) => {
    const { action, loan: id } = (e.target as HTMLElement).closest<HTMLElement>('[data-loan]')?.dataset ?? {};
    const loan = loans.find((l) => l.id === Number(id));
    if (!loan) return;
    if (action === 'repay') repayForm(loan);
    else if (action === 'lend') lendForm(loan);
    else if (action === 'edit') editForm(loan);
    else if (confirm(`Remove ${loan.name} from this list? Entries you recorded stay in Transactions and your balance does not change.`)) {
      try {
        await api.deleteLoan(loan.id);
        showToast('Removed', 'success');
        await load();
      } catch {
        showToast('Could not remove it', 'error');
      }
    }
  });
  void load();
}
