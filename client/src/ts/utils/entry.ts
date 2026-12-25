// How a transaction is shown in lists and exports.
import { peso } from './format.js';
import type { EntryType, Transaction } from '../types.js';

/** Whether an entry of this type takes money out of the balance. */
export const goesOut = (type: EntryType) => type === 'expense' || type === 'lent';

const BY_TYPE: Partial<Record<EntryType, { name: string; icon: string }>> = {
  borrowed: { name: 'Borrowed money', icon: '🤝' },
  lent: { name: 'Money lent', icon: '💸' },
  repaid: { name: 'Paid back to you', icon: '💵' },
};

/** Borrowed and lent money has no category, so it goes by its type. Plain text: escape it. */
export function entryCategory(t: Transaction): { name: string; icon: string } {
  return BY_TYPE[t.type] ?? { name: t.category_name || 'Uncategorized', icon: t.category_icon || '•' };
}

/** The signed amount; only income is coloured as a gain. */
export const entryAmount = (t: Transaction) =>
  `<span class="amount ${t.type === 'income' ? 'positive' : ''}">${goesOut(t.type) ? '−' : '+'}${peso(t.amount)}</span>`;
