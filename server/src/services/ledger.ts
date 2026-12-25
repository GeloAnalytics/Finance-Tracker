// Keeps bills, debts, savings goals and set-aside money in step with the
// transactions that record their payments.
import { PoolClient } from 'pg';

export interface PaymentLink {
  type: 'income' | 'expense' | 'borrowed' | 'lent' | 'repaid';
  amount: number;
  debt_id?: number | null;
  savings_goal_id?: number | null;
  reserve_id?: number | null;
}

/**
 * How much a transaction counts towards what it is linked to. Income linked to
 * a savings goal is a withdrawal, so it counts against the goal; money borrowed
 * adds to its debt.
 */
export function paymentEffect(tx: PaymentLink): number {
  const amount = Number(tx.amount);
  if (tx.savings_goal_id) return tx.type === 'expense' ? amount : -amount;
  return tx.type === 'expense' ? amount : tx.type === 'borrowed' ? -amount : 0;
}

/** The effect of a linked payment changed by `delta` pesos; apply that change. */
export async function applyPaymentChange(
  client: PoolClient, userId: number, link: Omit<PaymentLink, 'amount'>, delta: number,
): Promise<void> {
  if (!delta) return;
  if (link.debt_id && link.type === 'borrowed') {
    // More or less was borrowed, so what the debt started at moves as well.
    // Taking back all that was ever borrowed leaves no debt to list.
    await client.query(
      `DELETE FROM debts WHERE id = $2 AND user_id = $3
         AND total_amount - $1::numeric <= 0 AND current_balance - $1::numeric <= 0`,
      [delta, link.debt_id, userId]
    );
    await client.query(
      `UPDATE debts SET current_balance = GREATEST(current_balance - $1::numeric, 0),
         total_amount = GREATEST(total_amount - $1::numeric, current_balance - $1::numeric, 0.01),
         is_active = (current_balance - $1::numeric > 0), updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [delta, link.debt_id, userId]
    );
  } else if (link.debt_id) {
    await client.query(
      `UPDATE debts SET current_balance = GREATEST(current_balance - $1::numeric, 0),
         total_amount = GREATEST(total_amount, current_balance - $1::numeric),
         is_active = (current_balance - $1::numeric > 0), updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [delta, link.debt_id, userId]
    );
  }
  if (link.savings_goal_id) {
    await client.query(
      `UPDATE savings_goals SET current_amount = GREATEST(current_amount + $1::numeric, 0),
         is_completed = (current_amount + $1::numeric >= target_amount), updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [delta, link.savings_goal_id, userId]
    );
  }
  if (link.reserve_id) {
    await client.query(
      'UPDATE reserves SET amount = GREATEST(amount - $1::numeric, 0), updated_at = NOW() WHERE id = $2 AND user_id = $3',
      [delta, link.reserve_id, userId]
    );
  }
}

/**
 * Marks the bill or item paid by this transaction as unpaid again, and removes
 * the next month's copy that paying it created.
 */
export async function reopenPaidItem(client: PoolClient, userId: number, transactionId: number): Promise<void> {
  await client.query(
    `DELETE FROM bills_and_items n USING bills_and_items b
      WHERE b.paid_transaction_id = $1 AND b.user_id = $2 AND n.id = b.next_bill_id AND n.status = 'pending'`,
    [transactionId, userId]
  );
  await client.query(
    `UPDATE bills_and_items SET status = 'pending', paid_transaction_id = NULL, updated_at = NOW()
      WHERE paid_transaction_id = $1 AND user_id = $2`,
    [transactionId, userId]
  );
}
