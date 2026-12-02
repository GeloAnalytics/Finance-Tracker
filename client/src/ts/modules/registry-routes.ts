// The pages each feature module adds. main.ts registers them with the router.
// Kept apart from registry-api.ts so views (which import api.ts) and api.ts
// never import each other.
import { renderGroceries } from './groceries/view.js';
import { renderTasks } from './tasks/view.js';
import { renderMeals } from './meals/view.js';
import { renderCookbook } from './cookbook/view.js';

export const MODULE_ROUTES: { route: string; render: () => void | Promise<void> }[] = [
  { route: 'groceries', render: renderGroceries },
  { route: 'tasks', render: renderTasks },
  { route: 'meals', render: renderMeals },
  { route: 'cookbook', render: renderCookbook },
];
