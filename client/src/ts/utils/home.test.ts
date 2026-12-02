import { describe, expect, it } from 'vitest';
import { formatQuantity, guessAisle, mergeIntoList } from './grocery';
import { weekDates, weekStart } from './meals';
import type { GroceryItem } from '../types-home';

const item = (over: Partial<GroceryItem>): GroceryItem => ({
  id: 1, name: 'Onion', quantity: 1, unit: null, price: 0, aisle: 'produce',
  is_checked: false, note: null, created_at: '2026-12-01T00:00:00Z', ...over,
});

describe('grocery helpers', () => {
  it('guesses an aisle from the name', () => {
    expect(guessAisle('Fresh Milk')).toBe('dairy');
    expect(guessAisle('Chicken thighs')).toBe('meat');
    expect(guessAisle('Frozen peas')).toBe('frozen');
    expect(guessAisle('Dishwashing liquid')).toBe('household');
    expect(guessAisle('Mystery item')).toBe('other');
  });

  it('formats an amount with its unit, hiding a lone "1"', () => {
    expect(formatQuantity(2, 'kg')).toBe('2 kg');
    expect(formatQuantity(1.5, null)).toBe('1.5');
    expect(formatQuantity(1, null)).toBe('');
    expect(formatQuantity(0.333, 'cup')).toBe('0.33 cup');
  });

  it('tops up a matching unchecked item and adds the rest', () => {
    let id = 10;
    const result = mergeIntoList(
      [item({ id: 1, name: 'Onion', quantity: 2 })],
      [
        { name: 'onion', quantity: 1 },
        { name: 'Onion', quantity: 1 },
        { name: 'Soy sauce', quantity: 0.5, unit: 'cup' },
        { name: 'Salt', quantity: null },
      ],
      () => id++,
    );
    expect(result).toMatchObject({ added: 2, merged: 1 });
    expect(result.list.find((i) => i.id === 1)?.quantity).toBe(4);
    expect(result.list.map((i) => i.name)).toEqual(['Onion', 'Soy sauce', 'Salt']);
    expect(result.list.find((i) => i.name === 'Salt')).toMatchObject({ quantity: 1, aisle: 'pantry' });
  });

  it('does not merge into a checked item or one with a different unit', () => {
    const result = mergeIntoList(
      [item({ id: 1, name: 'Rice', unit: 'kg', is_checked: true }), item({ id: 2, name: 'Flour', unit: 'g' })],
      [{ name: 'Rice', quantity: 1, unit: 'kg' }, { name: 'Flour', quantity: 1, unit: 'cup' }],
      () => 99,
    );
    expect(result).toMatchObject({ added: 2, merged: 0 });
  });

  it('leaves the original list untouched', () => {
    const list = [item({ id: 1, quantity: 2 })];
    mergeIntoList(list, [{ name: 'Onion', quantity: 3 }], () => 5);
    expect(list[0].quantity).toBe(2);
  });
});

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
