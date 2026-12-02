// Demo-mode groceries. Follows server/src/modules/groceries.

import { demoSection, getDemoData, saveDemoData } from '../../demo/mock-store.js';
import { addDays, todayString } from '../../utils/date.js';
import { guessAisle, mergeIntoList, type IncomingItem } from './utils.js';
import type {
  CreateGroceryDTO,
  FinishShoppingResult,
  GroceryItem,
  GroceryMergeResult,
  GroceryResponse,
  GrocerySuggestion,
  UpdateGroceryDTO,
} from './types.js';

interface GroceryDemo {
  items: GroceryItem[];
  /** Items from finished trips, kept so they can be suggested again. */
  history: (GroceryItem & { archived_at: string })[];
  nextId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

function seed(): GroceryDemo {
  const now = new Date().toISOString();
  const today = todayString();
  const item = (id: number, name: string, quantity: number, unit: string | null, price: number, aisle: GroceryItem['aisle'], checked = false): GroceryItem => ({
    id, name, quantity, unit, price, aisle, is_checked: checked, note: null, created_at: now,
  });
  return {
    items: [
      item(1, 'Bananas', 6, 'pcs', 60, 'produce'),
      item(2, 'Chicken thighs', 1, 'kg', 240, 'meat'),
      item(3, 'Fresh milk', 2, 'L', 190, 'dairy'),
      item(4, 'Jasmine rice', 5, 'kg', 330, 'pantry'),
      item(5, 'Eggs', 1, 'dozen', 120, 'dairy', true),
      item(6, 'Dishwashing liquid', 1, 'bottle', 85, 'household'),
    ],
    history: [
      { ...item(7, 'Pandesal', 10, 'pcs', 50, 'bakery'), archived_at: addDays(today, -6) },
      { ...item(8, 'Tomatoes', 4, 'pcs', 40, 'produce'), archived_at: addDays(today, -6) },
    ],
    nextId: 9,
  };
}

const store = () => demoSection('groceries', seed);
const sum = (rows: GroceryItem[]) => rows.reduce((total, item) => total + item.price, 0);

/** Used by other modules' demo APIs to send ingredients to the list. */
export function addToDemoGroceryList(items: IncomingItem[]): GroceryMergeResult {
  const data = store();
  const outcome = mergeIntoList(data.items, items, () => data.nextId++);
  data.items = outcome.list;
  saveDemoData();
  return { added: outcome.added, merged: outcome.merged };
}

export const mockGroceriesApi = {
  getGroceries: async (): Promise<GroceryResponse> => {
    await delay();
    const { items } = store();
    return {
      // Copies, as a real response would be: the page must never edit the store.
      data: [...items].sort((a, b) => Number(a.is_checked) - Number(b.is_checked) || a.id - b.id).map((item) => ({ ...item })),
      estimated_total: sum(items),
      checked_total: sum(items.filter((item) => item.is_checked)),
      remaining_count: items.filter((item) => !item.is_checked).length,
    };
  },

  getGrocerySuggestions: async (): Promise<GrocerySuggestion[]> => {
    await delay();
    const { items, history } = store();
    const onList = new Set(items.map((item) => item.name.toLowerCase()));
    const seen = new Set<string>();
    return [...history]
      .sort((a, b) => b.archived_at.localeCompare(a.archived_at))
      .filter((item) => {
        const key = item.name.toLowerCase();
        if (onList.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 20)
      .map(({ name, quantity, unit, price, aisle }) => ({ name, quantity, unit, price, aisle }));
  },

  createGrocery: async (data: CreateGroceryDTO): Promise<GroceryItem> => {
    await delay();
    const state = store();
    const item: GroceryItem = {
      id: state.nextId++,
      name: data.name.trim(),
      quantity: data.quantity ?? 1,
      unit: data.unit?.trim() || null,
      price: data.price ?? 0,
      aisle: data.aisle ?? guessAisle(data.name),
      is_checked: false,
      note: data.note?.trim() || null,
      created_at: new Date().toISOString(),
    };
    state.items.push(item);
    saveDemoData();
    return { ...item };
  },

  updateGrocery: async (id: number, data: UpdateGroceryDTO): Promise<GroceryItem> => {
    await delay();
    const item = store().items.find((row) => row.id === id);
    if (!item) throw new Error('Item not found');
    Object.assign(item, data, {
      ...(data.unit !== undefined && { unit: data.unit?.trim() || null }),
      ...(data.note !== undefined && { note: data.note?.trim() || null }),
    });
    saveDemoData();
    return { ...item };
  },

  deleteGrocery: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    const state = store();
    state.items = state.items.filter((row) => row.id !== id);
    saveDemoData();
    return { message: 'Item deleted', id };
  },

  finishShopping: async (logExpense: boolean, amount?: number | null): Promise<FinishShoppingResult> => {
    await delay();
    const state = store();
    const checked = state.items.filter((item) => item.is_checked);
    if (checked.length === 0) throw new Error('Check off at least one item first');

    const archivedAt = todayString();
    state.history.push(...checked.map((item) => ({ ...item, archived_at: archivedAt })));
    state.items = state.items.filter((item) => !item.is_checked);

    let transaction: FinishShoppingResult['transaction'] = null;
    const spent = amount ?? sum(checked);
    if (logExpense && spent > 0) {
      const demo = getDemoData();
      const raw = {
        id: demo.nextIds.transaction++,
        type: 'expense' as const,
        amount: spent,
        category_id: demo.categories.find((c) => c.name === 'Groceries')?.id ?? null,
        description: `Groceries (${checked.length} items)`,
        date: todayString(),
        created_at: new Date().toISOString(),
      };
      demo.transactions.push(raw);
      transaction = { id: raw.id, amount: raw.amount };
    }
    saveDemoData();
    return { archived: checked.length, transaction };
  },
};
