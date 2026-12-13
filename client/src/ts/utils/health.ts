// Mirrors server/src/services/health.ts so demo mode scores like the live app.
import type { HealthFactor } from '../types.js';

export interface HealthInput {
  /** Income and spending over the same stretch. Money set aside is not spending. */
  income: number;
  spending: number;
  /** How many months that stretch is; half a month for one of two paydays. */
  months: number;
  /** Total monthly payments due on active debts. */
  debtPayments: number;
  overdueBills: number;
  /** Money kept rather than spent: all income minus spending, or goal balances. */
  cushion: number;
  /** Budget limits over the stretch, and how many were not exceeded. */
  limitsTotal: number;
  limitsKept: number;
}

export interface HealthResult {
  /** null when there is no income to judge against. */
  score: number | null;
  factors: HealthFactor[];
}

const clamp = (n: number) => Math.min(Math.max(n, 0), 1);
const percent = (n: number) => `${Math.round(n * 100)}%`;
const pesos = (n: number) => `₱${Math.ceil(n).toLocaleString('en-US')}`;

/**
 * 0–100 from savings rate (30), months of spending covered (25), debt payments
 * against income (20), overdue bills (15) and budget limits kept (10). Without
 * any limits that part is left out and the rest are scaled to 100. Each factor
 * short of full marks says what would earn them.
 */
export function calculateHealth(input: HealthInput): HealthResult {
  if (input.income <= 0 || input.months <= 0) return { score: null, factors: [] };

  const monthlyIncome = input.income / input.months;
  const monthlySpending = input.spending / input.months;

  const savingsRate = (input.income - input.spending) / input.income;
  const debtShare = input.debtPayments / monthlyIncome;
  const cushion = Math.max(input.cushion, 0);
  const covered = monthlySpending > 0 ? cushion / monthlySpending : cushion > 0 ? 3 : 0;

  const factor = (label: string, share: number, max: number, detail: string, next: string): HealthFactor => {
    const points = Math.round(clamp(share) * max);
    return points < max ? { label, points, max, detail, next } : { label, points, max, detail };
  };

  const factors: HealthFactor[] = [
    factor('Savings rate', savingsRate / 0.2, 30,
      savingsRate >= 0 ? `You kept ${percent(savingsRate)} of your income.` : 'You spent more than you earned.',
      `Full points at 20% kept: about ${pesos(monthlySpending - monthlyIncome * 0.8)} less spending a month.`),
    factor('Debt payments', 1 - debtShare / 0.4, 20,
      input.debtPayments > 0 ? `Debt payments are ${percent(debtShare)} of monthly income.` : 'No debt payments due.',
      'The less of your income goes to debt, the more points; 40% or more earns nothing.'),
    factor('Bills', input.overdueBills === 0 ? 1 : input.overdueBills === 1 ? 1 / 3 : 0, 15,
      input.overdueBills === 0 ? 'No overdue bills.'
        : `${input.overdueBills} overdue ${input.overdueBills === 1 ? 'bill' : 'bills'}.`,
      `Full points once ${input.overdueBills === 1 ? 'it is' : 'they are'} paid.`),
    factor('Cushion', covered / 3, 25,
      `Money kept covers ${covered >= 12 ? '12+' : covered.toFixed(1)} months of spending.`,
      `Full points at 3 months: about ${pesos(monthlySpending * 3 - cushion)} more kept.`),
  ];
  if (input.limitsTotal > 0) {
    factors.push(factor('Staying within limits', input.limitsKept / input.limitsTotal, 10,
      `${input.limitsKept} of ${input.limitsTotal} budget limits were not exceeded.`,
      'Full points when no category goes over its limit.'));
  }

  const points = factors.reduce((sum, f) => sum + f.points, 0);
  const possible = factors.reduce((sum, f) => sum + f.max, 0);
  return { score: Math.round((points / possible) * 100), factors };
}
