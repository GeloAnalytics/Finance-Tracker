import type { MealSlot } from '../types-home.js';
import { addDays, parseDate } from './date.js';

export const SLOTS: { key: MealSlot; label: string }[] = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'dinner', label: 'Dinner' },
  { key: 'snack', label: 'Snack' },
];

/** The Monday of the week that contains the date. */
export function weekStart(date: string): string {
  const day = parseDate(date).getDay(); // 0 = Sunday
  return addDays(date, -((day + 6) % 7));
}

/** Seven consecutive dates starting at a Monday. */
export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}
