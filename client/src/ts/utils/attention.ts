// What on the Overview is worth acting on, most pressing first. It goes by what
// is recorded, due or expected, never by averages or an earlier period.
import { formatDate, todayString } from './date.js';
import { peso } from './format.js';
import type { DashboardData } from '../types.js';

export interface Attention {
  tone: 'bad' | 'warn' | 'info';
  title: string;
  detail: string;
  href: string;
  action: string;
}

const MOST = 4;
const names = (list: string[]) => (list.length > 2 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(' and '));

/** Titles and details are plain text: escape them before showing them. */
export function needsAttention(summary: DashboardData): Attention[] {
  const { outlook, current, period } = summary;
  const { due, next } = outlook;
  const found: Attention[] = [];
  const payday = formatDate(period.next_payday, { month: 'short', day: 'numeric' });

  const day = (date: string) => formatDate(date, { month: 'short', day: 'numeric' });
  // Kept money whose day has come. It counts, but the balance lacks it until it is withdrawn.
  const ready = outlook.kept.filter((k) => k.from <= todayString());
  const readyTotal = ready.reduce((sum, k) => sum + k.amount, 0);
  const [stage, following] = outlook.stages;

  if (outlook.balance_today + readyTotal < 0) {
    // Nobody holds less than nothing: the records are missing something.
    const { dated_ahead: ahead } = outlook;
    found.push({
      tone: 'bad',
      title: `Your records come to ${peso(outlook.balance_today)} today`,
      detail: ahead
        ? `${peso(ahead.amount)} of income is dated ${formatDate(ahead.date, { month: 'short', day: 'numeric' })}. If it has already arrived, change it to the day it came.`
        : 'Some income, or money you started with, is probably not recorded yet.',
      href: '#transactions',
      action: 'Check entries',
    });
  } else if (outlook.left < 0) {
    const short = -outlook.left;
    const covered = outlook.still_expected >= short;
    found.push({
      tone: covered ? 'warn' : 'bad',
      title: `${peso(short)} short before ${payday}`,
      detail: covered
        ? `The ${peso(outlook.still_expected)} still expected covers it once it comes in.`
        : due.total > 0
          ? `${peso(due.total)} is due before then. See what can wait${
            summary.reserved.set_aside > 0 ? ', or use money you set aside' : summary.total_saved > 0 ? ', or move some back from savings' : ''}.`
          : 'More is set aside than is in your balance.',
      href: due.total > 0 ? '#bills' : '#budget',
      action: due.total > 0 ? 'See bills' : 'See budget',
    });
  }

  if (stage.left < 0 && outlook.left >= 0 && following) {
    found.push({
      tone: 'bad',
      title: `${peso(-stage.left)} short before ${day(following.from)}`,
      detail: `The money you kept covers it, but only from ${day(following.from)}. See what can wait, or start using it sooner.`,
      href: '#savings',
      action: 'See goals',
    });
  }

  const late = due.items.filter((item) => item.overdue);
  if (late.length) {
    const onlyDebts = late.every((item) => item.source === 'debt');
    found.push({
      tone: 'bad',
      title: `${late.length} payment${late.length === 1 ? '' : 's'} past due, ${peso(late.reduce((sum, item) => sum + item.amount, 0))}`,
      detail: `${names(late.map((item) => item.name))}. If already paid, record it so these figures are right.`,
      href: onlyDebts ? '#debts' : '#bills',
      action: onlyDebts ? 'See debts' : 'See bills',
    });
  }

  if (ready.length) {
    found.push({
      tone: 'info',
      title: `${peso(readyTotal)} in ${names(ready.map((k) => k.name))} is ready to spend`,
      detail: 'It already counts in what you have left. Withdraw it so your balance shows it too.',
      href: '#savings',
      action: 'Withdraw',
    });
  }

  if (next.income > 0 && next.left < 0) {
    found.push({
      tone: 'warn',
      title: `The next ${period.paydays.length > 1 ? 'pay' : 'month'} is ${peso(-next.left)} short`,
      detail: `${peso(next.income)} expected, ${peso(next.due + next.recorded)} due or already recorded.`,
      href: '#budget',
      action: 'Plan it',
    });
  }

  const { monthly_income: income, monthly_expenses: spent, monthly_borrowed: borrowed } = summary;
  if (income > 0 && spent > income) {
    found.push({
      tone: 'bad',
      title: `${peso(spent - income)} more spent than came in since ${formatDate(period.start, { month: 'short', day: 'numeric' })}`,
      detail: `${peso(income)} came in and ${peso(spent)} went out.${borrowed > 0 ? ` Another ${peso(borrowed)} was borrowed, which has to be paid back.` : ''}`,
      href: '#budget',
      action: 'See budget',
    });
  }

  const [over, ...others] = current.over_limit;
  if (over) {
    found.push({
      tone: 'warn',
      title: `${over.name} is ${peso(over.amount)} over its limit`,
      detail: others.length ? `Also over: ${names(others.map((c) => c.name))}.` : `The limit was ${peso(over.limit)}.`,
      href: '#budget',
      action: 'See limits',
    });
  }

  const { late: unpaid } = summary.owed_to_you;
  if (unpaid.length) {
    const total = unpaid.reduce((sum, loan) => sum + loan.amount, 0);
    found.push({
      tone: 'info',
      title: unpaid.length === 1
        ? `${unpaid[0].name} was to pay you back ${peso(total)} by ${formatDate(unpaid[0].due_date, { month: 'short', day: 'numeric' })}`
        : `${names(unpaid.map((loan) => loan.name))} are late paying you back ${peso(total)}`,
      detail: 'If it has arrived, record it with Got paid. If not, you may want to ask, or agree on a new date.',
      href: '#debts',
      action: 'See loans',
    });
  }

  const { costliest, interest_a_month: interest } = outlook.debt;
  if (costliest && interest >= 1) {
    found.push({
      tone: 'info',
      title: `Debt interest costs about ${peso(interest)} a month`,
      detail: `${costliest.name} has the highest rate, ${costliest.rate}% a year, so extra paid there saves the most.`,
      href: '#debts',
      action: 'See debts',
    });
  }

  return found.slice(0, MOST);
}
