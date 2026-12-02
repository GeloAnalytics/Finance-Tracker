// Groceries: the module's public surface. Other modules import from here only.
export { default as groceryRoutes } from './routes';
export { addToGroceryList } from './service';
export type { IncomingItem } from './service';
export { quantity as quantitySchema } from './schemas';
