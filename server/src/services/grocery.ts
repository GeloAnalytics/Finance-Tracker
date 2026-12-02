// Shared grocery-list logic: aisle guessing and merging new items into the list.

export const AISLES = ['produce', 'meat', 'dairy', 'bakery', 'pantry', 'frozen', 'beverages', 'household', 'other'] as const;
export type Aisle = (typeof AISLES)[number];

// First match wins, so more specific groups come first.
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

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

export interface IncomingItem {
  name: string;
  quantity?: number | null;
  unit?: string | null;
}

const keyOf = (name: string, unit?: string | null) => `${name.trim().toLowerCase()}|${(unit ?? '').trim().toLowerCase()}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Adds items to the open grocery list. An item that is already on the list with
 * the same name and unit and not yet checked is topped up instead of repeated.
 * Run it inside a transaction when the caller has one.
 */
export async function addToGroceryList(
  db: Queryable,
  userId: number,
  items: IncomingItem[],
): Promise<{ added: number; merged: number }> {
  // Combine repeats within the batch first (the same ingredient in two dishes).
  const combined = new Map<string, { name: string; unit: string | null; quantity: number | null }>();
  for (const item of items) {
    const name = item.name.trim();
    if (!name) continue;
    const unit = item.unit?.trim() || null;
    const key = keyOf(name, unit);
    const current = combined.get(key);
    if (!current) {
      combined.set(key, { name, unit, quantity: item.quantity ?? null });
    } else if (item.quantity != null) {
      current.quantity = (current.quantity ?? 0) + item.quantity;
    }
  }

  let added = 0;
  let merged = 0;
  for (const item of combined.values()) {
    const existing = await db.query(
      `SELECT id FROM grocery_items
       WHERE user_id = $1 AND archived_at IS NULL AND is_checked = FALSE
         AND LOWER(name) = LOWER($2) AND COALESCE(LOWER(unit), '') = $3
       ORDER BY id LIMIT 1`,
      [userId, item.name, (item.unit ?? '').toLowerCase()],
    );
    if (existing.rows.length > 0) {
      // An ingredient with no amount ("salt") has nothing to add to the total.
      if (item.quantity != null) {
        await db.query(
          'UPDATE grocery_items SET quantity = quantity + $1, updated_at = NOW() WHERE id = $2 AND user_id = $3',
          [round2(item.quantity), existing.rows[0].id, userId],
        );
      }
      merged++;
    } else {
      await db.query(
        `INSERT INTO grocery_items (user_id, name, quantity, unit, aisle)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, item.name, round2(item.quantity ?? 1), item.unit, guessAisle(item.name)],
      );
      added++;
    }
  }
  return { added, merged };
}
