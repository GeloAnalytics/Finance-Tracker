// What is ahead: the money left until the next payday once everything due by
// then is paid, what the next pay leaves after its own bills, and what the
// debts cost. Built on the Budget page's plan, so the two pages agree. No
// database access; demo mode has a copy in client/src/ts/utils/outlook.ts that
// a client test compares.
import { shareFor, Plan, PlanLine } from './planner';
import { calculatePayoff, PayoffDebt } from './payoff';

/** Savings that are spending money kept for later, and the day it is for. */
export interface KeptMoney { name: string; amount: number; from: string }

/** Part of the time until the next payday, with the money there is for it. */
export interface Stage {
  from: string;
  to: string;
  days: number;
  /** What it has after its own bills and debts; below 0 is short. */
  left: number;
  per_day: number;
}

export interface OutlookInput {
  today: string;
  /** The first day of the next period. */
  next_payday: string;
  /** Every recorded entry added up, whatever its date. */
  balance: number;
  setAside: number;
  /** Goals that hold spending money. It is not in `balance`. */
  kept: KeptMoney[];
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
  /**
   * The balance up to the next payday, and money kept to spend by then, less
   * money set aside and `due`; below 0 is short.
   */
  left: number;
  /** What can go a day for now: the first stage's figure. */
  per_day: number;
  /** Kept money that is for the time before the next payday. */
  kept: KeptMoney[];
  /** One, or one more for each later day that kept money starts. They add up to `left`. */
  stages: Stage[];
  /** Income expected in this period that has not been recorded. */
  still_expected: number;
  /**
   * The next pay: what is expected, what falls due in its period, what is
   * already recorded as spent or saved from it, what is kept for it, and the rest.
   */
  next: { income: number; due: number; recorded: number; kept: number; left: number };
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

const dayBefore = (date: string) => new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);

/**
 * Splits the days until the next payday where kept money starts, so none of it
 * is spread over the days before. Each stage pays what falls due in it.
 */
function buildStages(input: OutlookInput, kept: KeptMoney[], due: DueItem[], inHand: number): Stage[] {
  const { today, next_payday: end } = input;
  const starts = [today, ...new Set(kept.map((k) => k.from).filter((from) => from > today))];
  // The stage a day falls in; days already past belong to the first.
  const at = (date: string | null) => Math.max(starts.filter((start) => date !== null && start <= date).length - 1, 0);
  const money = starts.map(() => 0);
  money[0] = inHand;
  for (const k of kept) money[at(k.from)] += k.amount;
  for (const e of input.entries) if (e.date > today && e.date < end) money[at(e.date)] += change(e);
  for (const item of due) money[at(item.date)] -= item.amount;
  // What a later stage cannot pay has to be kept back from the ones before it.
  for (let i = money.length - 1; i > 0; i--) {
    if (money[i] < 0) {
      money[i - 1] += money[i];
      money[i] = 0;
    }
  }
  return starts.map((from, i) => {
    const until = starts[i + 1] ?? end;
    const days = Math.max(Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000), 1);
    const left = round(money[i]);
    return { from, to: dayBefore(until), days, left, per_day: Math.floor(round(Math.max(left, 0) / days * 100)) / 100 };
  });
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
  const total = (list: KeptMoney[]) => round(list.reduce((sum, k) => sum + k.amount, 0));
  const kept = input.kept.filter((k) => k.from < input.next_payday).sort((a, b) => a.from.localeCompare(b.from));
  const nextKept = total(input.kept.filter((k) => k.from >= input.next_payday && k.from <= nextPeriod.end));
  const left = round(input.balance - net(input.next_payday) - input.setAside - due + total(kept));
  const stages = buildStages(input, kept, items, balanceToday - input.setAside);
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
    per_day: stages[0].per_day,
    kept,
    stages,
    still_expected: round(Math.max(period.income - period.received, 0)),
    next: { income: nextPeriod.income, due: nextDue, recorded, kept: nextKept, left: round(nextPeriod.income + nextKept - nextDue - recorded) },
    debt: {
      interest_a_month: round(owing.reduce((sum, d) => sum + (d.balance * d.annualRate) / 1200, 0)),
      months_left: payoff.payable ? payoff.total_months : null,
      costliest: costliest ? { name: costliest.name, rate: costliest.annualRate } : null,
    },
  };
}
