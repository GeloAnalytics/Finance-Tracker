import { describe, expect, it } from 'vitest';
import { clampQuantity, formatQuantity, guessAisle, mergeIntoList } from './utils';
import type { GroceryItem } from './types';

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

  it('keeps new amounts between 0.01 and 100000, and never tops up by nothing', () => {
    expect(clampQuantity(0.0025)).toBe(0.01);
    expect(clampQuantity(0.336)).toBe(0.34);
    expect(clampQuantity(250000)).toBe(100000);
    const result = mergeIntoList([item({ id: 1, name: 'Pepper', unit: 'tsp', quantity: 1 })],
      [{ name: 'Pepper', quantity: 0.001, unit: 'tsp' }, { name: 'Saffron', quantity: 0.002, unit: 'g' }], () => 2);
    expect(result.list.map((i) => i.quantity)).toEqual([1, 0.01]);
    expect(result).toMatchObject({ added: 1, merged: 1 });
  });

  it('leaves the original list untouched', () => {
    const list = [item({ id: 1, quantity: 2 })];
    mergeIntoList(list, [{ name: 'Onion', quantity: 3 }], () => 5);
    expect(list[0].quantity).toBe(2);
  });
});
