import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, todayString } from '../utils/date.js';
import { createViewModal } from '../utils/view-modal.js';
import { icon } from '../icons.js';
import { peso } from '../utils/format.js';
import type { Wallet, WalletsResponse } from '../types.js';

export const renderWallets = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Wallets</h2>
        <p class="page-subtitle">Where your money is kept: cash, bank, e-wallets.</p>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-secondary" id="btn-move-money">${icon('activity')}Move money</button>
        <button type="button" class="btn btn-primary" id="btn-add-wallet">${icon('add')}Add wallet</button>
      </div>
    </div>

    <section class="stat-row">
      <div class="stat"><div class="stat-label">Balance</div><div class="stat-value" id="wallet-total">…</div><div class="stat-note">All your money</div></div>
      <div class="stat"><div class="stat-label">Not in a wallet</div><div class="stat-value" id="wallet-unassigned">…</div><div class="stat-note">Recorded without one</div></div>
    </section>

    <section class="card">
      <div class="card-head"><h3>Your wallets</h3></div>
      <div id="wallet-list" class="rows"><div class="empty-state">Loading wallets…</div></div>
    </section>

    <section class="card">
      <div class="card-head"><h3>Recent moves</h3></div>
      <div id="transfer-list" class="rows"><div class="empty-state">Loading…</div></div>
    </section>
  `;

  const walletModal = createViewModal({
    title: 'Add wallet',
    form: true,
    bodyHtml: `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="wallet-name">Name</label>
          <input type="text" id="wallet-name" class="form-input" maxlength="50" placeholder="e.g. Cash, BPI, GCash" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="wallet-icon">Icon (emoji)</label>
          <input type="text" id="wallet-icon" class="form-input" maxlength="4">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="wallet-opening">Starting amount (₱)</label>
        <input type="number" inputmode="decimal" id="wallet-opening" class="form-input" step="0.01" placeholder="0.00">
        <span class="form-hint">Only for money you never recorded as income, because it is added to your balance. For money already counted, leave this at 0 and use “Move money”.</span>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save wallet</button>
      </div>
    `,
  });

  const moveModal = createViewModal({
    title: 'Move money',
    form: true,
    bodyHtml: `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="move-from">From</label>
          <select class="form-select" id="move-from"></select>
        </div>
        <div class="form-group">
          <label class="form-label" for="move-to">To</label>
          <select class="form-select" id="move-to"></select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="move-amount">Amount (₱)</label>
          <input type="number" inputmode="decimal" id="move-amount" class="form-input" step="0.01" min="0.01" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="move-date">Date</label>
          <input type="date" id="move-date" class="form-input" required>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="move-note">Note (optional)</label>
        <input type="text" id="move-note" class="form-input" maxlength="255" placeholder="e.g. ATM withdrawal">
      </div>
      <span class="form-hint">Moving money is not income or spending, so your balance stays the same.</span>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Move money</button>
      </div>
    `,
  });

  const field = <T extends HTMLElement = HTMLInputElement>(root: HTMLElement, id: string) => root.querySelector<T>(`#${id}`)!;

  let wallets: Wallet[] = [];
  let editingId: number | null = null;

  const placeName = (id: number | null) => wallets.find((w) => w.id === id)?.name ?? 'Not in a wallet';

  const load = async () => {
    let response: WalletsResponse;
    try {
      response = await api.getWallets();
    } catch {
      showToast('Failed to load wallets', 'error');
      return;
    }
    const list = document.getElementById('wallet-list');
    const transfers = document.getElementById('transfer-list');
    if (!list || !transfers) return; // navigated away
    wallets = response.data;
    document.getElementById('wallet-total')!.textContent = peso(response.total);
    document.getElementById('wallet-unassigned')!.textContent = peso(response.unassigned);

    list.innerHTML = wallets.length ? wallets.map((w) => `
      <div class="row has-actions">
        <span class="tile">${escapeHtml(w.icon || '👛')}</span>
        <div>
          <div class="row-title">${escapeHtml(w.name)}</div>
          ${w.opening_balance ? `<div class="row-meta">Started with ${peso(w.opening_balance)}</div>` : ''}
        </div>
        <div class="row-end">
          <span class="amount ${w.balance < 0 ? 'negative' : ''}">${peso(w.balance)}</span>
          <span class="row-end">
            <button type="button" class="icon-btn btn-edit-wallet" data-id="${w.id}" aria-label="Edit ${escapeHtml(w.name)}" title="Edit">${icon('edit')}</button>
            <button type="button" class="icon-btn danger btn-delete-wallet" data-id="${w.id}" aria-label="Delete ${escapeHtml(w.name)}" title="Delete">${icon('trash')}</button>
          </span>
        </div>
      </div>
    `).join('') : '<div class="empty-state">No wallets yet. Add one for each place you keep money, then pick it when you record something.</div>';

    transfers.innerHTML = response.transfers.length ? response.transfers.map((t) => `
      <div class="row">
        <span class="tile">${icon('activity')}</span>
        <div>
          <div class="row-title">${escapeHtml(placeName(t.from_wallet_id))} → ${escapeHtml(placeName(t.to_wallet_id))}</div>
          <div class="row-meta"><span>${formatDate(t.date)}</span>${t.note ? `<span>${escapeHtml(t.note)}</span>` : ''}</div>
        </div>
        <div class="row-end">
          <span class="amount">${peso(t.amount)}</span>
          <button type="button" class="icon-btn danger btn-undo-move" data-id="${t.id}" aria-label="Undo move" title="Undo">${icon('trash')}</button>
        </div>
      </div>
    `).join('') : '<div class="empty-state">No money moved between wallets yet.</div>';

    list.querySelectorAll<HTMLButtonElement>('.btn-edit-wallet').forEach((btn) => {
      btn.addEventListener('click', () => openWallet(wallets.find((w) => w.id === Number(btn.dataset.id))));
    });
    list.querySelectorAll<HTMLButtonElement>('.btn-delete-wallet').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wallet = wallets.find((w) => w.id === Number(btn.dataset.id));
        if (!wallet) return;
        const opening = wallet.opening_balance ? ` Its starting amount of ${peso(wallet.opening_balance)} leaves your balance.` : '';
        if (!confirm(`Delete "${wallet.name}"? Its transactions are kept, as not in a wallet.${opening}`)) return;
        try {
          await api.deleteWallet(wallet.id);
          showToast('Wallet deleted', 'success');
          await load();
        } catch {
          showToast('Failed to delete wallet', 'error');
        }
      });
    });
    transfers.querySelectorAll<HTMLButtonElement>('.btn-undo-move').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Undo this move?')) return;
        try {
          await api.deleteTransfer(Number(btn.dataset.id));
          showToast('Move undone', 'success');
          await load();
        } catch {
          showToast('Failed to undo the move', 'error');
        }
      });
    });
  };

  const openWallet = (wallet?: Wallet) => {
    editingId = wallet?.id ?? null;
    walletModal.setTitle(wallet ? 'Edit wallet' : 'Add wallet');
    field(walletModal.body, 'wallet-name').value = wallet?.name ?? '';
    field(walletModal.body, 'wallet-icon').value = wallet?.icon ?? '👛';
    field(walletModal.body, 'wallet-opening').value = wallet?.opening_balance ? String(wallet.opening_balance) : '';
    walletModal.open();
    field(walletModal.body, 'wallet-name').focus();
  };

  walletModal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      name: field(walletModal.body, 'wallet-name').value.trim(),
      icon: field(walletModal.body, 'wallet-icon').value.trim() || '👛',
      opening_balance: Number(field(walletModal.body, 'wallet-opening').value) || 0,
    };
    if (!data.name) { showToast('Enter a name', 'error'); return; }
    try {
      if (editingId === null) await api.createWallet(data);
      else await api.updateWallet(editingId, data);
      walletModal.close();
      showToast('Wallet saved', 'success');
      await load();
    } catch (err: any) {
      showToast(err.message || 'Failed to save wallet', 'error');
    }
  });

  document.getElementById('btn-add-wallet')?.addEventListener('click', () => openWallet());

  document.getElementById('btn-move-money')?.addEventListener('click', () => {
    if (!wallets.length) { showToast('Add a wallet first', 'info'); return; }
    const options = '<option value="">Not in a wallet</option>' + wallets
      .map((w) => `<option value="${w.id}">${escapeHtml(w.icon ?? '')} ${escapeHtml(w.name)}</option>`).join('');
    const from = field<HTMLSelectElement>(moveModal.body, 'move-from');
    const to = field<HTMLSelectElement>(moveModal.body, 'move-to');
    from.innerHTML = options;
    to.innerHTML = options;
    to.value = String(wallets[0].id);
    field(moveModal.body, 'move-amount').value = '';
    field(moveModal.body, 'move-date').value = todayString();
    field(moveModal.body, 'move-note').value = '';
    moveModal.open();
    field(moveModal.body, 'move-amount').focus();
  });

  moveModal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const from = field<HTMLSelectElement>(moveModal.body, 'move-from').value;
    const to = field<HTMLSelectElement>(moveModal.body, 'move-to').value;
    const amount = Number(field(moveModal.body, 'move-amount').value);
    if (from === to) { showToast('Choose two different places', 'error'); return; }
    if (!(amount > 0)) { showToast('Enter an amount above ₱0', 'error'); return; }
    try {
      await api.createTransfer({
        from_wallet_id: from ? Number(from) : null,
        to_wallet_id: to ? Number(to) : null,
        amount,
        date: field(moveModal.body, 'move-date').value || undefined,
        note: field(moveModal.body, 'move-note').value.trim() || undefined,
      });
      moveModal.close();
      showToast('Money moved', 'success');
      await load();
    } catch (err: any) {
      showToast(err.message || 'Failed to move money', 'error');
    }
  });

  await load();
};
