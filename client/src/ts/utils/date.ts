// Calendar dates travel as YYYY-MM-DD strings and are always read and written in
// the user's local time. `new Date('2026-11-30')` and toISOString() both go
// through UTC, which shifts the day in most time zones.

export function toDateString(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function todayString(now: Date = new Date()): string {
  return toDateString(now);
}

export function parseDate(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatDate(
  value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
): string {
  return value ? parseDate(value).toLocaleDateString('en-US', options) : '—';
}

export function addDays(value: string, days: number): string {
  const date = parseDate(value);
  date.setDate(date.getDate() + days);
  return toDateString(date);
}

export type DueState = 'overdue' | 'soon' | null;

/** Something due today is due soon, not overdue. */
export function dueState(due: string | null, today: string = todayString()): DueState {
  if (!due) return null;
  const day = due.slice(0, 10);
  if (day < today) return 'overdue';
  return day <= addDays(today, 7) ? 'soon' : null;
}

export type DateFilter = '' | 'current_month' | 'last_30' | 'last_90';

export function dateRange(filter: string, today: string = todayString()): { from?: string; to?: string } {
  if (filter === 'current_month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (filter === 'last_30') return { from: addDays(today, -30), to: today };
  if (filter === 'last_90') return { from: addDays(today, -90), to: today };
  return {};
}
