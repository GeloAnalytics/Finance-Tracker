// OneHarbor — types for the home modules: groceries, tasks, cookbook and meals.

// ── Groceries ───────────────────────────────────────────────────────────────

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

export interface GroceryMergeResult {
  added: number;
  merged: number;
}

// ── Tasks ───────────────────────────────────────────────────────────────────

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'doing' | 'done';

export interface Task {
  id: number;
  parent_id: number | null;
  title: string;
  notes: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
  subtasks: Task[];
}

export interface CreateTaskDTO {
  title: string;
  notes?: string | null;
  priority?: TaskPriority;
  due_date?: string | null;
  parent_id?: number | null;
}

export type UpdateTaskDTO = Partial<Omit<CreateTaskDTO, 'parent_id'>> & { status?: TaskStatus };

// ── Cookbook and meal plan ──────────────────────────────────────────────────

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type DishKind = 'cook' | 'order';

export interface Ingredient {
  id?: number;
  name: string;
  quantity: number | null;
  unit: string | null;
}

export interface Dish {
  id: number;
  name: string;
  kind: DishKind;
  meal_types: MealSlot[];
  servings: number;
  prep_minutes: number | null;
  instructions: string | null;
  is_favorite: boolean;
  created_at: string;
  ingredients: Ingredient[];
}

export interface CreateDishDTO {
  name: string;
  kind?: DishKind;
  meal_types?: MealSlot[];
  servings?: number;
  prep_minutes?: number | null;
  instructions?: string | null;
  is_favorite?: boolean;
  ingredients?: { name: string; quantity?: number | null; unit?: string | null }[];
}

export type UpdateDishDTO = Partial<CreateDishDTO>;

export interface MealEntry {
  id: number;
  date: string;
  slot: MealSlot;
  dish_id: number | null;
  title: string;
  dish_kind: DishKind | null;
}

export interface CreateMealDTO {
  date: string;
  slot: MealSlot;
  dish_id?: number | null;
  title?: string | null;
}

export type UpdateMealDTO = Partial<CreateMealDTO>;
