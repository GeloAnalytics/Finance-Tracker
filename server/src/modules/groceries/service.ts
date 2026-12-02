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

// The column is DECIMAL(10,2) with CHECK (quantity > 0), and the API accepts
// up to 100000. Scaling a recipe down can produce amounts that round to zero.
export const MIN_QUANTITY = 0.01;
export const MAX_QUANTITY = 100000;
export const clampQuantity = (n: number) =>
  Math.min(MAX_QUANTITY, Math.max(MIN_QUANTITY, Math.round(n * 100) / 100));

// Second key for pg_advisory_xact_lock(key, userId); the first is the account.
const GROCERY_MERGE_LOCK = 727275;

const keyOf = (name: string, unit?: string | null) => `${name.trim().toLowerCase()}|${(unit ?? '').trim().toLowerCase()}`;

/**
 * Adds items to the open grocery list. An item that is already on the list with
 * the same name and unit and not yet checked is topped up instead of repeated.
 * Must run inside the caller's transaction: it takes a per-account lock so two
 * requests cannot both add the same new item, and it makes three queries at
 * most however many items there are.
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
  if (combined.size === 0) return { added: 0, merged: 0 };

  await db.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [userId, GROCERY_MERGE_LOCK]);

  const open = await db.query(
    `SELECT id, name, unit FROM grocery_items
     WHERE user_id = $1 AND archived_at IS NULL AND is_checked = FALSE
     ORDER BY id`,
    [userId],
  );
  const onList = new Map<string, number>();
  for (const row of open.rows) {
    const key = keyOf(row.name, row.unit);
    if (!onList.has(key)) onList.set(key, row.id);
  }

  const topUps: { id: number; quantity: number }[] = [];
  const inserts: { name: string; unit: string | null; quantity: number }[] = [];
  let merged = 0;
  for (const [key, item] of combined) {
    const id = onList.get(key);
    if (id === undefined) {
      inserts.push({ name: item.name, unit: item.unit, quantity: clampQuantity(item.quantity ?? 1) });
      continue;
    }
    merged++;
    // An ingredient with no amount ("salt") has nothing to add to the total.
    const extra = item.quantity == null ? 0 : Math.round(item.quantity * 100) / 100;
    if (extra > 0) topUps.push({ id, quantity: extra });
  }

  if (topUps.length > 0) {
    await db.query(
      `UPDATE grocery_items g
       SET quantity = LEAST(g.quantity + t.quantity, ${MAX_QUANTITY}), updated_at = NOW()
       FROM unnest($1::int[], $2::numeric[]) AS t(id, quantity)
       WHERE g.id = t.id AND g.user_id = $3`,
      [topUps.map(t => t.id), topUps.map(t => t.quantity), userId],
    );
  }
  if (inserts.length > 0) {
    await db.query(
      `INSERT INTO grocery_items (user_id, name, quantity, unit, aisle)
       SELECT $1, name, quantity, unit, aisle
       FROM unnest($2::text[], $3::numeric[], $4::text[], $5::text[]) AS t(name, quantity, unit, aisle)`,
      [userId, inserts.map(i => i.name), inserts.map(i => i.quantity), inserts.map(i => i.unit), inserts.map(i => guessAisle(i.name))],
    );
  }
  return { added: inserts.length, merged };
}
