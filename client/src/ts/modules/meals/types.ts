import type { DishKind, MealSlot } from '../cookbook';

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
