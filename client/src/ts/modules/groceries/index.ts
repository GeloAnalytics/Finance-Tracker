// Groceries: the module's public surface. Other modules import from here only.
export type { GroceryMergeResult } from './types.js';
export { UNITS, formatQuantity } from './utils.js';
export { addToDemoGroceryList } from './mock.js';
