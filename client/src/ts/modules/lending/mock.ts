// Demo-mode money lent to others. Follows server/src/services/lending.ts and
// server/src/modules/lending.
import { demoSection, getDemoData, saveDemoData } from '../../demo/mock-store.js';
import { addDays, todayString } from '../../utils/date.js';
import type { Loan, LoansResponse, UntrackedLoanDTO, UpdateLoanDTO } from './types.js';

type StoredLoan = Omit<Loan, 'lent' | 'repaid' | 'owed'>;
interface LendingDemo { loans: StoredLoan[]; nextId: number }
export interface LoanTarget { loan_id?: number | null; new_loan?: { name: string; due_date?: string | null } }

const delay = () => new Promise((resolve) => setTimeout(resolve, 100));
const cents = (value: number) => Math.round(value * 100) / 100;

const store = () => demoSection('lending', (): LendingDemo => ({
  loans: [{ id: 1, name: 'Ana', due_date: addDays(todayString(), 6), untracked: 1500, forgiven: false }],
  nextId: 2,
}));

function withTotals(loan: StoredLoan): Loan {
  const sum = (type: string) => getDemoData().transactions
    .filter((t) => t.loan_id === loan.id && t.type === type).reduce((total, t) => total + t.amount, 0);
  const lent = cents(loan.untracked + sum('lent'));
  const repaid = cents(sum('repaid'));
  return { ...loan, lent, repaid, owed: loan.forgiven ? 0 : Math.max(cents(lent - repaid), 0) };
}

function find(id: number): StoredLoan {
  const loan = store().loans.find((l) => l.id === id);
  if (!loan) throw new Error('That person is no longer on your list. Reload and try again.');
  return loan;
}

export const demoLoans = (): Loan[] => store().loans.map(withTotals)
  .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.id - b.id);

function loanToLendUnder(target: LoanTarget): Loan {
  const { new_loan: person } = target;
  const state = store();
  let loan = target.loan_id ? find(target.loan_id) : undefined;
  if (!loan) {
    if (!person) throw new Error('Say who you lent it to');
    loan = state.loans.find((l) => l.name.toLowerCase() === person.name.toLowerCase() && !l.forgiven);
    if (!loan) {
      loan = { id: state.nextId++, name: person.name, due_date: null, untracked: 0, forgiven: false };
      state.loans.push(loan);
    }
  }
  // Lending again after everything was paid back starts afresh.
  loan.due_date = person?.due_date ?? (withTotals(loan).owed > 0 ? loan.due_date : null);
  loan.forgiven = false;
  return withTotals(loan);
}

/** The loan an entry goes under, checked for what it can take. */
export function loanForEntry(
  entry: LoanTarget & { type: 'lent' | 'repaid'; amount: number },
  counted: { loan_id?: number | null; amount: number } = { loan_id: null, amount: 0 },
): Loan {
  if (entry.type === 'lent') return loanToLendUnder(entry);
  if (!entry.loan_id) throw new Error('Say who paid you back');
  const loan = withTotals(find(entry.loan_id));
  const left = cents(loan.lent - loan.repaid + (counted.loan_id === loan.id ? counted.amount : 0));
  if (entry.amount > left + 0.005) {
    throw new Error(left > 0
      ? `${loan.name} only owes you ₱${left.toLocaleString('en-US', { minimumFractionDigits: 2 })}. Record anything extra as income.`
      : `${loan.name} does not owe you anything.`);
  }
  return loan;
}

/** Drops a loan that nothing was lent under any more. */
export function tidyLoan(id: number | null | undefined): void {
  if (!id) return;
  const state = store();
  const used = getDemoData().transactions.some((t) => t.loan_id === id);
  state.loans = state.loans.filter((l) => l.id !== id || l.untracked > 0 || used);
}

export function lendingSummary(today: string) {
  const open = demoLoans().filter((loan) => loan.owed > 0);
  return {
    total: cents(open.reduce((sum, loan) => sum + loan.owed, 0)),
    people: open.length,
    late: open.filter((loan) => loan.due_date && loan.due_date < today)
      .map((loan) => ({ name: loan.name, amount: loan.owed, due_date: loan.due_date! })),
  };
}

export const mockLendingApi = {
  getLoans: async (): Promise<LoansResponse> => {
    await delay();
    const data = demoLoans();
    return { data, total_owed: cents(data.reduce((sum, loan) => sum + loan.owed, 0)) };
  },
  addUntrackedLoan: async (data: UntrackedLoanDTO): Promise<Loan> => {
    await delay();
    const { id } = loanToLendUnder({ new_loan: data });
    const loan = find(id);
    loan.untracked = cents(loan.untracked + data.amount);
    saveDemoData();
    return withTotals(loan);
  },
  updateLoan: async (id: number, data: UpdateLoanDTO): Promise<Loan> => {
    await delay();
    const loan = find(id);
    Object.assign(loan, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)));
    saveDemoData();
    return withTotals(loan);
  },
  deleteLoan: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    find(id);
    store().loans = store().loans.filter((l) => l.id !== id);
    for (const t of getDemoData().transactions) if (t.loan_id === id) t.loan_id = null;
    saveDemoData();
    return { message: 'Removed', id };
  },
};
