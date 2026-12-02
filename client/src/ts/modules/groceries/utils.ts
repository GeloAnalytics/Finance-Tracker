// Grocery helpers shared by the view and the demo API. The server has its own
// copy of the aisle guessing and merging (server/src/modules/groceries/service.ts).
import type { Aisle, GroceryItem } from './types.js';

export const AISLES: { key: Aisle; label: string }[] = [
  { key: 'produce', label: 'Produce' },
  { key: 'meat', label: 'Meat & seafood' },
  { key: 'dairy', label: 'Dairy & eggs' },
  { key: 'bakery', label: 'Bakery' },
  { key: 'pantry', label: 'Pantry' },
  { key: 'frozen', label: 'Frozen' },
  { key: 'beverages', label: 'Beverages' },
  { key: 'household', label: 'Household' },
  { key: 'other', label: 'Other' },
];

export const UNITS = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'bottle', 'can', 'dozen', 'cup', 'tbsp', 'tsp'];

const AISLE_WORDS: [Aisle, RegExp][] = [
  ['frozen', /\b(frozen|ice cream|nuggets)\b/],
  ['household', /\b(soap|detergent|tissue|toilet|shampoo|toothpaste|dishwashing|bleach|trash bag|sponge|foil|napkin)\b/],
  ['beverages', /\b(water|juice|soda|coffee|tea|beer|wine|milo|cola|drink)\b/],
  ['bakery', /\b(bread|pandesal|bun|cake|tortilla|pastry|croissant)\b/],
  ['dairy', /\b(milk|cheese|butter|yogurt|yoghurt|cream|egg|eggs)\b/],
  ['meat', /\b(chicken|pork|beef|fish|shrimp|squid|tuna|salmon|bacon|sausage|hotdog|ham|liempo|tilapia|bangus|meat)\b/],
  ['produce', /\b(apple|banana|mango|orange|lemon|calamansi|tomato|tomatoes|onion|garlic|ginger|potato|carrot|cabbage|lettuce|spinach|kangkong|eggplant|squash|cucumber|pepper|chili|corn|fruit|vegetable|herb|basil|parsley|scallion|celery|broccoli|mushroom|avocado|grapes|pineapple|watermelon|papaya)\b/],
  ['pantry', /\b(rice|pasta|noodles|flour|sugar|salt|oil|vinegar|soy sauce|sauce|ketchup|mayonnaise|spice|beans|lentil|oats|cereal|canned|sardines|spaghetti|cornstarch|honey|jam|peanut butter|broth|seasoning)\b/],
];

export function guessAisle(name: string): Aisle {
  const text = name.toLowerCase();
  for (const [aisle, pattern] of AISLE_WORDS) {
    if (pattern.test(text)) return aisle;
  }
  return 'other';
}

/** "2 kg", "1.5", or "" for a bare count of one with no unit. */
export function formatQuantity(quantity: number, unit: string | null): string {
  const amount = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 100) / 100);
  if (unit) return `${amount} ${unit}`;
  return quantity === 1 ? '' : amount;
}

export interface IncomingItem {
  name: string;
  quantity?: number | null;
  unit?: string | null;
}

const keyOf = (name: string, unit?: string | null) => `${name.trim().toLowerCase()}|${(unit ?? '').trim().toLowerCase()}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

// Same limits as the server: the column holds two decimals and must stay above zero.
export const MIN_QUANTITY = 0.01;
export const MAX_QUANTITY = 100000;
export const clampQuantity = (n: number) => Math.min(MAX_QUANTITY, Math.max(MIN_QUANTITY, round2(n)));

/**
 * Adds items to an open list: an unchecked item with the same name and unit is
 * topped up instead of repeated. Returns the new list and what happened.
 */
export function mergeIntoList(
  list: GroceryItem[],
  incoming: IncomingItem[],
  nextId: () => number,
  now: string = new Date().toISOString(),
): { list: GroceryItem[]; added: number; merged: number } {
  const combined = new Map<string, { name: string; unit: string | null; quantity: number | null }>();
  for (const item of incoming) {
    const name = item.name.trim();
    if (!name) continue;
    const unit = item.unit?.trim() || null;
    const key = keyOf(name, unit);
    const current = combined.get(key);
    if (!current) combined.set(key, { name, unit, quantity: item.quantity ?? null });
    else if (item.quantity != null) current.quantity = (current.quantity ?? 0) + item.quantity;
  }

  const next = list.map((item) => ({ ...item }));
  let added = 0;
  let merged = 0;
  for (const item of combined.values()) {
    const existing = next.find((row) => !row.is_checked && keyOf(row.name, row.unit) === keyOf(item.name, item.unit));
    if (existing) {
      const extra = item.quantity == null ? 0 : round2(item.quantity);
      if (extra > 0) existing.quantity = Math.min(MAX_QUANTITY, round2(existing.quantity + extra));
      merged++;
    } else {
      next.push({
        id: nextId(),
        name: item.name,
        quantity: clampQuantity(item.quantity ?? 1),
        unit: item.unit,
        price: 0,
        aisle: guessAisle(item.name),
        is_checked: false,
        note: null,
        created_at: now,
      });
      added++;
    }
  }
  return { list: next, added, merged };
}
