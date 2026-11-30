import { Request } from 'express';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;
const DEFAULT_TIMEZONE = 'Asia/Manila';

function formatInTimeZone(date: Date, timeZone: string): string {
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * "Today" as the user sees it. Hosted servers run in UTC, so the client sends
 * its local calendar date in X-Client-Date. A local date can differ from the
 * UTC date by at most one day, so anything further out is ignored.
 */
export function getToday(req?: Request, now: Date = new Date()): string {
  const header = req?.get('x-client-date');
  if (header && DATE_ONLY.test(header)) {
    const parsed = Date.parse(`${header}T00:00:00Z`);
    const utcToday = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    const isRealDate = !Number.isNaN(parsed) && new Date(parsed).toISOString().startsWith(header);
    if (isRealDate && Math.abs(parsed - utcToday) <= MS_PER_DAY) return header;
  }
  return formatInTimeZone(now, process.env.APP_TIMEZONE || DEFAULT_TIMEZONE);
}

export function monthYearOf(dateOnly: string): { month: number; year: number } {
  const [year, month] = dateOnly.split('-').map(Number);
  return { month, year };
}
