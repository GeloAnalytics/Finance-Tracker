// What is ahead: the money left until the next payday once everything due by
// then is paid, what the next pay leaves after its own bills, and what the
// debts cost. Built on the Budget page's plan, so the two pages agree. No
// database access; demo mode has a copy in client/src/ts/utils/outlook.ts that
// a client test compares.
import { shareFor, Plan, PlanLine } from './planner';
import { calculatePayoff, PayoffDebt } from './payoff';

export interface OutlookInput {
  today: string;
  /** The first day of the next period. */
  next_payday: string;
  /** Every recorded entry added up, whatever its date. */
  balance: number;
  setAside: number;
  /** Recorded entries dated after today; earlier ones are ignored. */
  entries: { date: string; type: 'income' | 'expense' | 'borrowed' | 'lent' | 'repaid'; amount: number; budget_group: string | null }[];
  /** The plan with today's period on show, and the one with the next period. */
  now: Plan;
  next: Plan;
  debts: (PayoffDebt & { id: number })[];
}

export interface DueItem {
  source: 'bill' | 'debt';
  ref_id: number;
  name: string;
  /** Null for a debt with no due day. */
  date: string | null;
  amount: number;
  overdue: boolean;
}

export interface Outlook {
  /** The balance without entries dated after today. */
  balance_today: number;
  /** The first income recorded with a date still to come. */
  dated_ahead: { amount: number; date: string } | null;
  /** Days until the next payday, today included. */
  days_left: number;
  /** Unpaid bills, planned purchases and debt minimums up to the next payday. */
  due: { total: number; items: DueItem[] };
  /** The balance up to the next payday less money set aside and `due`; below 0 is short. */
  left: number;
  per_day: number;
  /** Income expected in this period that has not been recorded. */
  still_expected: number;
  /**
   * The next pay: what is expected, what falls due in its period, what is
   * already recorded as spent or saved from it, and the rest.
   */
  next: { income: number; due: number; recorded: number; left: number };
  debt: {
    interest_a_month: number;
    /** Months to clear every debt at the minimum payments; null if they never do. */
    months_left: number | null;
    /** The debt with the highest interest rate, if any charges interest. */
    costliest: { name: string; rate: number } | null;
  };
}

const round = (value: number) => Math.round(value * 100) / 100;
const goesOut = (e: OutlookInput['entries'][number]) => e.type === 'expense' || e.type === 'lent';
const change = (e: OutlookInput['entries'][number]) => (goesOut(e) ? -e.amount : e.amount);

/** What is still unpaid of a line by the end of pay period `slot`. */
function unpaidBy(plan: Plan, line: PlanLine, slot: number): number {
  if (line.excluded || line.status === 'paid') return 0;
  const count = plan.periods.length;
  let owed = 0;
  for (let i = 1; i <= slot; i++) owed += shareFor(line.amount, line.slot, i, count);
  return round(Math.max(owed - (line.paid ?? 0), 0));
}

export function buildOutlook(input: OutlookInput): Outlook {
  const { today, now, next } = input;

  const items = now.lines
    .map((line): DueItem => ({
      source: line.source, ref_id: line.ref_id, name: line.name, date: line.date,
      amount: unpaidBy(now, line, now.slot), overdue: line.status === 'overdue',
    }))
    .filter((item) => item.amount > 0);
  const due = round(items.reduce((sum, item) => sum + item.amount, 0));

  const nextPeriod = next.periods[next.slot - 1];
  const nextDue = round(next.lines.reduce((sum, line) => {
    // Within one month, what is unpaid from this period is already in `due`.
    const before = now.months.includes(line.month) ? unpaidBy(next, line, next.slot - 1) : 0;
    const inPeriod = line.slot === null || line.slot === next.slot;
    if (!inPeriod) return sum;
    const owed = unpaidBy(next, line, next.slot) - before;
    if (line.source !== 'debt') return sum + owed;
    // A debt nearly cleared cannot be charged past its balance.
    const balance = input.debts.find((d) => d.id === line.ref_id)?.balance ?? 0;
    const dueNow = items.find((i) => i.source === 'debt' && i.ref_id === line.ref_id)?.amount ?? 0;
    return sum + Math.min(owed, Math.max(balance - dueNow, 0));
  }, 0));

  const daysLeft = Math.max(Math.round((Date.parse(input.next_payday) - Date.parse(today)) / 86_400_000), 1);
  // Pay and payments are often entered ahead, under the day they are for.
  // Those from the next payday on belong to the next pay, not to this one.
  const net = (from: string) => input.entries
    .filter((e) => e.date >= from)
    .reduce((sum, e) => sum + change(e), 0);
  const ahead = input.entries.filter((e) => e.date > today);
  const balanceToday = round(input.balance - ahead.reduce((sum, e) => sum + change(e), 0));
  const recorded = round(input.entries
    .filter((e) => goesOut(e) && e.date >= input.next_payday && e.date <= nextPeriod.end)
    .reduce((sum, e) => sum + e.amount, 0));
  const pay = ahead.filter((e) => e.type === 'income' && e.budget_group !== 'savings')
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const left = round(input.balance - net(input.next_payday) - input.setAside - due);
  const period = now.periods[now.slot - 1];

  const owing = input.debts.filter((d) => d.balance > 0);
  const payoff = calculatePayoff(owing, 'avalanche');
  const costliest = owing.filter((d) => d.annualRate > 0).sort((a, b) => b.annualRate - a.annualRate)[0];

  return {
    balance_today: balanceToday,
    dated_ahead: pay ? { amount: pay.amount, date: pay.date } : null,
    days_left: daysLeft,
    due: { total: due, items },
    left,
    per_day: Math.floor((Math.max(left, 0) / daysLeft) * 100) / 100,
    still_expected: round(Math.max(period.income - period.received, 0)),
    next: { income: nextPeriod.income, due: nextDue, recorded, left: round(nextPeriod.income - nextDue - recorded) },
    debt: {
      interest_a_month: round(owing.reduce((sum, d) => sum + (d.balance * d.annualRate) / 1200, 0)),
      months_left: payoff.payable ? payoff.total_months : null,
      costliest: costliest ? { name: costliest.name, rate: costliest.annualRate } : null,
    },
  };
}
