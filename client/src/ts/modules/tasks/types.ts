export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'doing' | 'done';

export interface Task {
  id: number;
  parent_id: number | null;
  title: string;
  notes: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
  subtasks: Task[];
}

export interface CreateTaskDTO {
  title: string;
  notes?: string | null;
  priority?: TaskPriority;
  due_date?: string | null;
  parent_id?: number | null;
}

export type UpdateTaskDTO = Partial<Omit<CreateTaskDTO, 'parent_id'>> & { status?: TaskStatus };
