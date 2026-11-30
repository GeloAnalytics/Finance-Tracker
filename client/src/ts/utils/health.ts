// Mirrors server/src/services/health.ts so demo mode scores like the live app.
import type { HealthFactor } from '../types.js';

export const HEALTH_WINDOW_DAYS = 90;

export interface HealthInput {
  /** Income and spending inside the window. Money set aside is not spending. */
  income: number;
  spending: number;
  /** Days from the first transaction in the window to today. */
  spanDays: number;
  /** Total monthly payments due on active debts. */
  debtPayments: number;
  overdueBills: number;
  /** Money kept rather than spent: all income minus spending, or goal balances. */
  cushion: number;
}

export interface HealthResult {
  /** null when there is no recent income to judge against. */
  score: number | null;
  factors: HealthFactor[];
}

const clamp = (n: number) => Math.min(Math.max(n, 0), 1);
const percent = (n: number) => `${Math.round(n * 100)}%`;

/**
 * 0–100: savings rate (40), debt payments against income (30), overdue bills
 * (15) and months of spending covered (15). Income and spending always cover
 * the same period.
 */
export function calculateHealth(input: HealthInput): HealthResult {
  if (input.income <= 0) return { score: null, factors: [] };

  // At least one month, so a few days of records are not extrapolated.
  const months = Math.min(Math.max(input.spanDays, 30), HEALTH_WINDOW_DAYS) / 30;
  const monthlyIncome = input.income / months;
  const monthlySpending = input.spending / months;

  const savingsRate = (input.income - input.spending) / input.income;
  const debtShare = input.debtPayments / monthlyIncome;
  const covered = monthlySpending > 0
    ? Math.max(input.cushion, 0) / monthlySpending
    : input.cushion > 0 ? 3 : 0;

  const factors: HealthFactor[] = [
    {
      label: 'Savings rate',
      points: Math.round(clamp(savingsRate / 0.2) * 40),
      max: 40,
      detail: savingsRate >= 0
        ? `You kept ${percent(savingsRate)} of your income. 20% earns full points.`
        : 'You spent more than you earned.',
    },
    {
      label: 'Debt payments',
      points: Math.round(clamp(1 - debtShare / 0.4) * 30),
      max: 30,
      detail: input.debtPayments > 0
        ? `Debt payments are ${percent(debtShare)} of monthly income. 40% or more earns nothing.`
        : 'No debt payments due.',
    },
    {
      label: 'Bills',
      points: input.overdueBills === 0 ? 15 : input.overdueBills === 1 ? 5 : 0,
      max: 15,
      detail: input.overdueBills === 0
        ? 'No overdue bills.'
        : `${input.overdueBills} overdue ${input.overdueBills === 1 ? 'bill' : 'bills'}.`,
    },
    {
      label: 'Cushion',
      points: Math.round(clamp(covered / 3) * 15),
      max: 15,
      detail: `Money kept covers ${covered >= 12 ? '12+' : covered.toFixed(1)} months of spending. 3 earns full points.`,
    },
  ];

  return { score: factors.reduce((sum, f) => sum + f.points, 0), factors };
}
