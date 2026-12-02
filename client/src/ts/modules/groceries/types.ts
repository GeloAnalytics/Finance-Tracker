export type Aisle = 'produce' | 'meat' | 'dairy' | 'bakery' | 'pantry' | 'frozen' | 'beverages' | 'household' | 'other';

export interface GroceryItem {
  id: number;
  name: string;
  quantity: number;
  unit: string | null;
  /** What the whole line is expected to cost. */
  price: number;
  aisle: Aisle;
  is_checked: boolean;
  note: string | null;
  created_at: string;
}

export interface GroceryResponse {
  data: GroceryItem[];
  estimated_total: number;
  checked_total: number;
  remaining_count: number;
}

export interface CreateGroceryDTO {
  name: string;
  quantity?: number;
  unit?: string | null;
  price?: number;
  aisle?: Aisle;
  note?: string | null;
}

export type UpdateGroceryDTO = Partial<CreateGroceryDTO> & { is_checked?: boolean };

export interface GrocerySuggestion {
  name: string;
  quantity: number;
  unit: string | null;
  price: number;
  aisle: Aisle;
}

export interface FinishShoppingResult {
  archived: number;
  transaction: { id: number; amount: number } | null;
}

/** What happened when ingredients were sent to the list. */
export interface GroceryMergeResult {
  added: number;
  merged: number;
}
