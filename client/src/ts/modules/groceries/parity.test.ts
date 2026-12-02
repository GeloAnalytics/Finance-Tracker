// Demo mode copies the server's grocery logic so it works without a backend.
// These tests run both copies on the same input and require the same result,
// so a change to one that is not made to the other fails here.
import { describe, expect, it } from 'vitest';
import {
  AISLES as SERVER_AISLES,
  addToGroceryList,
  guessAisle as serverGuessAisle,
} from '../../../../../server/src/modules/groceries/service';
import { AISLES, guessAisle, mergeIntoList, type IncomingItem } from './utils';
import type { GroceryItem } from './types';

const item = (id: number, name: string, quantity: number, unit: string | null, is_checked = false): GroceryItem => ({
  id, name, quantity, unit, price: 0, aisle: guessAisle(name), is_checked, note: null, created_at: 'now',
});

// Applies the server's statements to an in-memory list.
function runServer(start: GroceryItem[], incoming: IncomingItem[]) {
  const list = start.map((row) => ({ ...row }));
  let nextId = 100;
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT id, name, unit FROM grocery_items')) {
        return { rows: list.filter((row) => !row.is_checked).sort((a, b) => a.id - b.id) };
      }
      if (sql.includes('UPDATE grocery_items')) {
        const [ids, quantities] = params as [number[], number[]];
        ids.forEach((id, k) => {
          const row = list.find((r) => r.id === id)!;
          row.quantity = Math.min(100000, Math.round((row.quantity + quantities[k]) * 100) / 100);
        });
      }
      if (sql.includes('INSERT INTO grocery_items')) {
        const [, names, quantities, units, aisles] = params as [number, string[], number[], (string | null)[], string[]];
        names.forEach((name, k) => list.push({
          ...item(nextId++, name, quantities[k], units[k]), aisle: aisles[k] as GroceryItem['aisle'],
        }));
      }
      return { rows: [] };
    },
  };
  return addToGroceryList(db, 1, incoming).then((outcome) => ({ outcome, list }));
}

function runClient(start: GroceryItem[], incoming: IncomingItem[]) {
  let nextId = 100;
  const { list, added, merged } = mergeIntoList(start, incoming, () => nextId++, 'now');
  return { outcome: { added, merged }, list };
}

const shape = (list: GroceryItem[]) =>
  list.map(({ name, quantity, unit, aisle, is_checked }) => ({ name, quantity, unit, aisle, is_checked }))
    .sort((a, b) => a.name.localeCompare(b.name) || Number(a.is_checked) - Number(b.is_checked));

const scenarios: { label: string; start: GroceryItem[]; incoming: IncomingItem[] }[] = [
  {
    label: 'a week of dishes onto a partly filled list',
    start: [item(1, 'Onion', 2, null), item(2, 'Rice', 1, 'kg', true), item(3, 'Fresh Milk', 1, 'L')],
    incoming: [
      { name: 'onion', quantity: 1 }, { name: 'Onion', quantity: 0.5, unit: null },
      { name: 'Rice', quantity: 2, unit: 'kg' }, { name: ' fresh milk ', quantity: 1, unit: ' l ' },
      { name: 'Salt', quantity: null }, { name: 'Soy sauce', quantity: 0.333, unit: 'cup' },
    ],
  },
  {
    label: 'amounts too small and too large',
    start: [item(1, 'Pepper', 1, 'tsp'), item(2, 'Water', 99999, 'L')],
    incoming: [
      { name: 'Pepper', quantity: 0.001, unit: 'tsp' }, { name: 'Saffron', quantity: 0.0025, unit: 'g' },
      { name: 'Water', quantity: 50, unit: 'L' }, { name: 'Flour', quantity: 250000, unit: 'g' },
    ],
  },
  {
    label: 'nothing usable',
    start: [item(1, 'Eggs', 12, 'pcs')],
    incoming: [{ name: '   ' }, { name: '' }],
  },
];

describe('demo grocery logic matches the server', () => {
  it('lists the same aisles', () => {
    expect(AISLES.map((a) => a.key)).toEqual([...SERVER_AISLES]);
  });

  it.each([
    'Fresh milk', 'Chicken thighs', 'Jasmine rice', 'Frozen peas', 'Dishwashing liquid', 'Pandesal',
    'Coffee', 'Calamansi', 'Ice cream', 'Peanut butter', 'Soy sauce', 'Bay leaves', 'Something odd', 'EGGS',
  ])('guesses the same aisle for "%s"', (name) => {
    expect(guessAisle(name)).toBe(serverGuessAisle(name));
  });

  it.each(scenarios)('merges the same way: $label', async ({ start, incoming }) => {
    const server = await runServer(start, incoming);
    const client = runClient(start, incoming);
    expect(client.outcome).toEqual(server.outcome);
    expect(shape(client.list)).toEqual(shape(server.list));
  });
});
