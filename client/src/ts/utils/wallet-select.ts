// The "Wallet" field used wherever money moves. Hidden until a wallet exists.
import { api } from '../api.js';
import { escapeHtml } from './sanitize.js';

const LAST_USED = 'oneharbor_wallet';

export const walletField = (id: string, label = 'Wallet') => `
  <div class="form-group hidden" data-wallet-group>
    <label class="form-label" for="${id}">${label}</label>
    <select class="form-select" id="${id}"></select>
  </div>
`;

/**
 * Fills the field. `selected` is the record's wallet (null for none); leave it
 * out for a new record to preselect the last one used.
 */
export async function fillWalletSelect(select: HTMLSelectElement, selected?: number | null): Promise<void> {
  const group = select.closest('[data-wallet-group]');
  select.innerHTML = '';
  group?.classList.add('hidden');
  try {
    const { data } = await api.getWallets();
    if (!data.length) return;
    select.innerHTML = '<option value="">Not in a wallet</option>' +
      data.map((w) => `<option value="${w.id}">${escapeHtml(w.icon ?? '')} ${escapeHtml(w.name)}</option>`).join('');
    const wanted = selected === undefined ? localStorage.getItem(LAST_USED) ?? '' : String(selected ?? '');
    select.value = data.some((w) => String(w.id) === wanted) ? wanted : '';
    group?.classList.remove('hidden');
  } catch {
    // Without the list the record is saved as it was.
  }
}

/** The chosen wallet, null for none, undefined when the field was never filled. */
export function walletValue(select: HTMLSelectElement): number | null | undefined {
  if (!select.options.length) return undefined;
  localStorage.setItem(LAST_USED, select.value);
  return select.value ? Number(select.value) : null;
}
