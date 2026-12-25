import { entryCategory } from './entry.js';
import type { Transaction } from '../types.js';

// Spreadsheet apps run a cell starting with these as a formula.
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvText(value: string): string {
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function transactionsToCsv(transactions: Transaction[]): string {
  const headers = ['ID', 'Date', 'Type', 'Category', 'Description', 'Amount (PHP)'];
  const rows = transactions.map(t => [
    t.id,
    t.date ? t.date.slice(0, 10) : '',
    t.type,
    csvText(entryCategory(t).name),
    csvText(t.description || ''),
    t.amount.toFixed(2),
  ]);
  // The byte-order mark makes Excel read the file as UTF-8.
  return '﻿' + [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
}
