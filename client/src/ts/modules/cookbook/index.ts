// Cookbook: the module's public surface. Other modules import from here only.
export type { Dish, DishKind, MealSlot } from './types.js';
export { SLOTS } from './utils.js';
export { demoDishes } from './mock.js';
