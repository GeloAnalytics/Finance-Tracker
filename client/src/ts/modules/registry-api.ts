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
import { notesApi } from './notes/api.js';
import { mockNotesApi } from './notes/mock.js';
import { plannerApi } from './planner/api.js';
import { mockPlannerApi } from './planner/mock.js';
import { lendingApi } from './lending/api.js';
import { mockLendingApi } from './lending/mock.js';

export const moduleLiveApi = {
  ...groceriesApi,
  ...tasksApi,
  ...cookbookApi,
  ...mealsApi,
  ...notesApi,
  ...plannerApi,
  ...lendingApi,
};

export const moduleMockApi = {
  ...mockGroceriesApi,
  ...mockTasksApi,
  ...mockCookbookApi,
  ...mockMealsApi,
  ...mockNotesApi,
  ...mockPlannerApi,
  ...mockLendingApi,
};
