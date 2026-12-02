// Demo-mode tasks. Follows server/src/modules/tasks.

import { demoSection, saveDemoData } from '../../demo/mock-store.js';
import { addDays, todayString } from '../../utils/date.js';
import type { CreateTaskDTO, Task, UpdateTaskDTO } from './types.js';

type StoredTask = Omit<Task, 'subtasks'>;

interface TaskDemo {
  /** Tasks and subtasks together; subtasks carry a parent_id. */
  tasks: StoredTask[];
  nextId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 } as const;

function seed(): TaskDemo {
  const today = todayString();
  const now = new Date().toISOString();
  const task = (id: number, title: string, priority: Task['priority'], due: string | null, extra: Partial<Task> = {}): StoredTask => ({
    id, parent_id: null, title, notes: null, priority, status: 'todo', due_date: due, completed_at: null, created_at: now, ...extra,
  });
  return {
    tasks: [
      task(1, 'Renew passport', 'high', addDays(today, 12), { notes: 'Bring the old passport and two ID photos.' }),
      task(2, 'Book appointment online', 'high', addDays(today, 2), { parent_id: 1, status: 'done', completed_at: now }),
      task(3, 'Get ID photos taken', 'medium', addDays(today, 6), { parent_id: 1 }),
      task(4, 'Fill in the application form', 'medium', addDays(today, 8), { parent_id: 1 }),
      task(5, 'Pay the electric bill', 'urgent', today),
      task(6, 'Call the dentist', 'medium', addDays(today, 3)),
      task(7, 'Clean out the garage', 'low', null),
      task(8, 'Water the plants', 'low', addDays(today, -1)),
      task(9, 'Reply to landlord', 'medium', addDays(today, -3), { status: 'done', completed_at: now }),
    ],
    nextId: 10,
  };
}

const store = () => demoSection('tasks', seed);

// A task with an open step is not finished.
function reopen(tasks: StoredTask[], id: number): void {
  const parent = tasks.find((row) => row.id === id);
  if (parent?.status === 'done') {
    parent.status = 'todo';
    parent.completed_at = null;
  }
}

export const mockTasksApi = {
  getTasks: async (scope: 'open' | 'done' = 'open'): Promise<Task[]> => {
    await delay();
    const { tasks } = store();
    const top = tasks.filter((task) => task.parent_id === null && (scope === 'done' ? task.status === 'done' : task.status !== 'done'));
    top.sort(scope === 'done'
      ? (a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')
      : (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
        || (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31')
        || b.created_at.localeCompare(a.created_at));
    return top.slice(0, scope === 'done' ? 100 : undefined).map((task) => ({
      ...task,
      subtasks: tasks.filter((sub) => sub.parent_id === task.id).sort((a, b) => a.id - b.id).map((sub) => ({ ...sub, subtasks: [] })),
    }));
  },

  createTask: async (data: CreateTaskDTO): Promise<Task> => {
    await delay();
    const state = store();
    if (data.parent_id) {
      const parent = state.tasks.find((task) => task.id === data.parent_id && task.parent_id === null);
      if (!parent) throw new Error('Parent task not found');
    }
    const task: StoredTask = {
      id: state.nextId++,
      parent_id: data.parent_id ?? null,
      title: data.title.trim(),
      notes: data.notes?.trim() || null,
      priority: data.priority ?? 'medium',
      status: 'todo',
      due_date: data.due_date ?? null,
      completed_at: null,
      created_at: new Date().toISOString(),
    };
    state.tasks.push(task);
    if (task.parent_id !== null) reopen(state.tasks, task.parent_id);
    saveDemoData();
    return { ...task, subtasks: [] };
  },

  updateTask: async (id: number, data: UpdateTaskDTO): Promise<Task> => {
    await delay();
    const { tasks } = store();
    const task = tasks.find((row) => row.id === id);
    if (!task) throw new Error('Task not found');
    const { status, ...fields } = data;
    Object.assign(task, fields);
    if (data.notes !== undefined) task.notes = data.notes?.trim() || null;
    if (status !== undefined) {
      const stamp = new Date().toISOString();
      task.status = status;
      task.completed_at = status === 'done' ? stamp : null;
      if (status === 'done') {
        // Finishing a task finishes its subtasks too.
        for (const sub of tasks.filter((row) => row.parent_id === id && row.status !== 'done')) {
          sub.status = 'done';
          sub.completed_at = stamp;
        }
      } else if (task.parent_id !== null) {
        // …and reopening a step reopens its task.
        reopen(tasks, task.parent_id);
      }
    }
    saveDemoData();
    return { ...task, subtasks: [] };
  },

  deleteTask: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    const state = store();
    state.tasks = state.tasks.filter((task) => task.id !== id && task.parent_id !== id);
    saveDemoData();
    return { message: 'Task deleted', id };
  },
};
