import { describe, expect, it } from 'vitest';
import { weekDates, weekStart } from './utils';

describe('meal plan weeks', () => {
  it('starts the week on Monday', () => {
    expect(weekStart('2026-12-02')).toBe('2026-11-30'); // Wednesday
    expect(weekStart('2026-11-30')).toBe('2026-11-30'); // Monday
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // Sunday belongs to the week before
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
  });

  it('lists seven days across a month end', () => {
    expect(weekDates('2026-11-30')).toEqual([
      '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
    ]);
  });
});
