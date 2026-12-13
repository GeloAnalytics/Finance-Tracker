// The pages each feature module adds. main.ts registers them with the router,
// which downloads each page's code the first time it opens.
// Kept apart from registry-api.ts so views (which import api.ts) and api.ts
// never import each other.
type Render = () => void | Promise<void>;

export const MODULE_ROUTES: { route: string; load: () => Promise<Render> }[] = [
  { route: 'groceries', load: () => import('./groceries/view.js').then((m) => m.renderGroceries) },
  { route: 'tasks', load: () => import('./tasks/view.js').then((m) => m.renderTasks) },
  { route: 'meals', load: () => import('./meals/view.js').then((m) => m.renderMeals) },
  { route: 'cookbook', load: () => import('./cookbook/view.js').then((m) => m.renderCookbook) },
  { route: 'notes', load: () => import('./notes/view.js').then((m) => m.renderNotes) },
  { route: 'planner', load: () => import('./planner/view.js').then((m) => m.renderPlanner) },
];
