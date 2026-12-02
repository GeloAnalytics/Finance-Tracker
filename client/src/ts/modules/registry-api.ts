// Every feature module's API calls, live and demo. api.ts and demo/mock-api.ts
// spread these in, so adding a module means adding one line to each object.
import { groceriesApi } from './groceries/api.js';
import { mockGroceriesApi } from './groceries/mock.js';
import { tasksApi } from './tasks/api.js';
import { mockTasksApi } from './tasks/mock.js';
import { cookbookApi } from './cookbook/api.js';
import { mockCookbookApi } from './cookbook/mock.js';
import { mealsApi } from './meals/api.js';
import { mockMealsApi } from './meals/mock.js';

export const moduleLiveApi = {
  ...groceriesApi,
  ...tasksApi,
  ...cookbookApi,
  ...mealsApi,
};

export const moduleMockApi = {
  ...mockGroceriesApi,
  ...mockTasksApi,
  ...mockCookbookApi,
  ...mockMealsApi,
};
