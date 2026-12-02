import { request, query } from '../../http.js';
import type { CreateTaskDTO, Task, UpdateTaskDTO } from './types.js';

export const tasksApi = {
  getTasks: (scope: 'open' | 'done' = 'open') => request<Task[]>(`/tasks${query({ scope })}`),
  createTask: (data: CreateTaskDTO) => request<Task>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
  updateTask: (id: number, data: UpdateTaskDTO) => request<Task>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTask: (id: number) => request<{ message: string; id: number }>(`/tasks/${id}`, { method: 'DELETE' }),
};
