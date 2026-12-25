// Money the user lent to other people. What someone still owes is worked out
// from the entries that point at their loan, so it cannot drift from them.
import { PoolClient } from 'pg';
import pool from '../db/connection';

type Db = Pick<PoolClient, 'query'>;

/** Refused for a reason the user can act on; `status` is the response code. */
export class LendingError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface Loan {
  id: number;
  name: string;
  due_date: string | null;
  untracked: number;
  forgiven: boolean;
  lent: number;
  repaid: number;
  /** What is still expected back: nothing once it was let go. */
  owed: number;
}

export interface NewLoan { name: string; due_date?: string | null }

export const isLending = (type: string): type is 'lent' | 'repaid' => type === 'lent' || type === 'repaid';

const cents = (value: number) => Math.round(value * 100) / 100;

export async function loadLoans(userId: number, db: Db = pool, id: number | null = null): Promise<Loan[]> {
  const result = await db.query(
    `SELECT l.id, l.name, TO_CHAR(l.due_date, 'YYYY-MM-DD') AS due_date, l.untracked, l.forgiven,
            COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'lent'), 0) AS lent,
            COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'repaid'), 0) AS repaid
       FROM loans_given l LEFT JOIN transactions t ON t.loan_id = l.id
      WHERE l.user_id = $1 AND ($2::int IS NULL OR l.id = $2)
      GROUP BY l.id ORDER BY l.due_date NULLS LAST, l.id`,
    [userId, id]
  );
  return result.rows.map((row: any) => {
    const untracked = Number(row.untracked);
    const lent = cents(untracked + Number(row.lent));
    const repaid = Number(row.repaid);
    return { ...row, untracked, lent, repaid, owed: row.forgiven ? 0 : Math.max(cents(lent - repaid), 0) };
  });
}

/** Locks one of the user's loans for the rest of the database transaction. */
async function lockLoan(client: PoolClient, userId: number, id: number): Promise<Loan> {
  const found = await client.query('SELECT id FROM loans_given WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId]);
  if (!found.rows.length) throw new LendingError(404, 'That person is no longer on your list. Reload and try again.');
  return (await loadLoans(userId, client, id))[0];
}

/**
 * The loan that more money is lent under: the one given, or the one for this
 * person, made when there is none yet. Lending again after everything was paid
 * back starts afresh, so the old date to pay by no longer holds.
 */
export async function loanToLendUnder(
  client: PoolClient, userId: number, target: { loan_id?: number | null; new_loan?: NewLoan },
): Promise<Loan> {
  const { new_loan: person } = target;
  let id = target.loan_id;
  if (!id) {
    if (!person) throw new LendingError(400, 'Say who you lent it to');
    id = (await client.query(
      'SELECT id FROM loans_given WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND NOT forgiven ORDER BY id LIMIT 1',
      [userId, person.name]
    )).rows[0]?.id
      ?? (await client.query('INSERT INTO loans_given (user_id, name) VALUES ($1, $2) RETURNING id', [userId, person.name])).rows[0].id;
  }
  const loan = await lockLoan(client, userId, id!);
  const due = person?.due_date ?? (loan.owed > 0 ? loan.due_date : null);
  await client.query('UPDATE loans_given SET due_date = $1, forgiven = FALSE, updated_at = NOW() WHERE id = $2', [due, loan.id]);
  return { ...loan, due_date: due };
}

/** The loan an entry of this type goes under, checked for what it can take. */
export async function loanForEntry(
  client: PoolClient, userId: number,
  entry: { type: 'lent' | 'repaid'; amount: number; loan_id?: number | null; new_loan?: NewLoan },
  /** What this same entry already counts as paid back on that loan. */
  counted: { loan_id: number | null; amount: number } = { loan_id: null, amount: 0 },
): Promise<Loan> {
  if (entry.type === 'lent') return loanToLendUnder(client, userId, entry);
  if (!entry.loan_id) throw new LendingError(400, 'Say who paid you back');
  const loan = await lockLoan(client, userId, entry.loan_id);
  const left = cents(loan.lent - loan.repaid + (counted.loan_id === loan.id ? counted.amount : 0));
  if (entry.amount > left + 0.005) {
    throw new LendingError(400, left > 0
      ? `${loan.name} only owes you ₱${left.toLocaleString('en-US', { minimumFractionDigits: 2 })}. Record anything extra as income.`
      : `${loan.name} does not owe you anything.`);
  }
  return loan;
}

/** Drops a loan that nothing was lent under any more. */
export async function tidyLoan(client: PoolClient, userId: number, id: number | null): Promise<void> {
  if (!id) return;
  await client.query(
    `DELETE FROM loans_given l WHERE l.id = $1 AND l.user_id = $2 AND l.untracked = 0
       AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.loan_id = l.id)`,
    [id, userId]
  );
}

/** What the Overview shows about money lent. */
export function lendingSummary(loans: Loan[], today: string) {
  const open = loans.filter((loan) => loan.owed > 0);
  return {
    total: cents(open.reduce((sum, loan) => sum + loan.owed, 0)),
    people: open.length,
    late: open.filter((loan) => loan.due_date && loan.due_date < today)
      .map((loan) => ({ name: loan.name, amount: loan.owed, due_date: loan.due_date! })),
  };
}
