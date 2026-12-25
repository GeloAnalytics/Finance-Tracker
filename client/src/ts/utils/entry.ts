// How a transaction is shown in lists and exports.
import { peso } from './format.js';
import type { Transaction } from '../types.js';

/** Borrowed money has no category, so it goes by its type. Plain text: escape it. */
export function entryCategory(t: Transaction): { name: string; icon: string } {
  if (t.type === 'borrowed') return { name: 'Borrowed money', icon: '🤝' };
  return { name: t.category_name || 'Uncategorized', icon: t.category_icon || '•' };
}

/** The signed amount; only income is coloured as a gain. */
export const entryAmount = (t: Transaction) =>
  `<span class="amount ${t.type === 'income' ? 'positive' : ''}">${t.type === 'expense' ? '−' : '+'}${peso(t.amount)}</span>`;
