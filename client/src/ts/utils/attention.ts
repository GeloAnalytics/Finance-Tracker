// What on the Overview is worth acting on, most pressing first.
import { formatDate } from './date.js';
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
  const { outlook, overall, current, period } = summary;
  const { due, next } = outlook;
  const found: Attention[] = [];
  const payday = formatDate(period.next_payday, { month: 'short', day: 'numeric' });

  if (outlook.balance_today < 0) {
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

  const usual = overall.everyday_a_day;
  if (outlook.left >= 0 && usual > 0 && outlook.per_day < usual * 0.7) {
    found.push({
      tone: 'warn',
      title: `Keep to ${peso(outlook.per_day)} a day until ${payday}`,
      detail: `You usually spend about ${peso(usual)} a day besides recorded bills and debts.`,
      href: '#transactions',
      action: 'See spending',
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

  if (overall.periods > 0 && overall.monthly_spending > overall.monthly_income) {
    found.push({
      tone: 'bad',
      title: `Spending runs ${peso(overall.monthly_spending - overall.monthly_income)} a month past your income`,
      detail: overall.monthly_borrowed > 0
        ? `On average. ${peso(overall.monthly_borrowed)} a month was borrowed, which has to be paid back.`
        : overall.categories.length
        ? `On average. Most goes to ${names(overall.categories.slice(0, 2).map((c) => c.name))}.`
        : 'On average over the last few months.',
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

  if (overall.months_covered !== null && overall.months_covered < 1) {
    found.push({
      tone: 'info',
      title: `Your money would last about ${Math.floor(overall.months_covered * 30)} days without income`,
      detail: `A first cushion of one month is ${peso(overall.monthly_spending)}.`,
      href: '#savings',
      action: 'See goals',
    });
  }

  return found.slice(0, MOST);
}
