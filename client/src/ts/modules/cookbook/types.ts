/** The meals a dish suits. The meal plan uses the same four. */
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
