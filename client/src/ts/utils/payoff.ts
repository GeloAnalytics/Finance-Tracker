// Demo-mode copy of server/src/services/payoff.ts — keep the two in step.
import type { PayoffPlan } from '../types.js';

export interface PayoffDebt {
  name: string;
  balance: number;
  annualRate: number;
  minPayment: number;
}

const MAX_MONTHS = 360;
const round = (n: number) => Math.round(n * 100) / 100;

export function calculatePayoff(
  input: PayoffDebt[],
  method: 'snowball' | 'avalanche',
  extraPayment = 0,
): PayoffPlan {
  const debts = input.filter((d) => d.balance > 0).map((d) => ({ ...d }));
  debts.sort(method === 'snowball' ? (a, b) => a.balance - b.balance : (a, b) => b.annualRate - a.annualRate);

  const order = debts.map((d) => ({ name: d.name, balance: d.balance, rate: d.annualRate }));
  const monthlyBudget = debts.reduce((sum, d) => sum + d.minPayment, 0) + extraPayment;
  const schedule: PayoffPlan['monthly_schedule'] = [];
  let totalInterest = 0;
  let totalPaid = 0;
  let month = 0;

  while (debts.some((d) => d.balance > 0) && month < MAX_MONTHS) {
    month++;
    let available = monthlyBudget;
    const paidThisMonth = debts.map(() => 0);

    for (const d of debts) {
      if (d.balance <= 0) continue;
      const interest = d.balance * (d.annualRate / 100 / 12);
      d.balance += interest;
      totalInterest += interest;
    }

    const pay = (index: number, amount: number) => {
      const d = debts[index];
      const paid = Math.min(amount, d.balance, available);
      if (paid <= 0) return;
      d.balance -= paid;
      if (d.balance <= 0.005) d.balance = 0;
      available -= paid;
      totalPaid += paid;
      paidThisMonth[index] += paid;
    };

    debts.forEach((d, i) => pay(i, d.minPayment));
    debts.forEach((_, i) => pay(i, available));

    if (month <= 24 || month % 6 === 0) {
      schedule.push({
        month,
        payments: debts
          .map((d, i) => ({ debt_name: d.name, payment: round(paidThisMonth[i]), remaining: round(d.balance) }))
          .filter((p) => p.payment > 0),
      });
    }
  }

  if (debts.some((d) => d.balance > 0)) {
    return { method, payable: false, total_months: 0, total_interest: 0, total_paid: 0, order, monthly_schedule: [] };
  }

  return {
    method,
    payable: true,
    total_months: month,
    total_interest: round(totalInterest),
    total_paid: round(totalPaid),
    order,
    monthly_schedule: schedule,
  };
}
