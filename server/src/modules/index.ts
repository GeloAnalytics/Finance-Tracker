// Every feature module is mounted here, behind authentication. Adding a module
// means adding one line to this list; nothing else in app.ts changes.
import type { Express, RequestHandler } from 'express';
import { groceryRoutes } from './groceries';
import { taskRoutes } from './tasks';
import { dishRoutes } from './cookbook';
import { mealRoutes } from './meals';

const MODULES = [
  { path: '/api/groceries', routes: groceryRoutes },
  { path: '/api/tasks', routes: taskRoutes },
  { path: '/api/dishes', routes: dishRoutes },
  { path: '/api/meals', routes: mealRoutes },
];

export function mountModules(app: Express, requireAuth: RequestHandler): void {
  for (const { path, routes } of MODULES) {
    app.use(path, requireAuth, routes);
  }
}
