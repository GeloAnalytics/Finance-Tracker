import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';
import { reportError } from '../../utils/error-report';

const PRIORITY_ORDER = `CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;

// GET /api/tasks?scope=open|done — top-level tasks, each with its subtasks.
export async function getTasks(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const done = req.query.scope === 'done';

    const tasks = await pool.query(
      done
        ? `SELECT * FROM tasks WHERE user_id = $1 AND parent_id IS NULL AND status = 'done'
           ORDER BY completed_at DESC NULLS LAST LIMIT 100`
        : `SELECT * FROM tasks WHERE user_id = $1 AND parent_id IS NULL AND status <> 'done'
           ORDER BY ${PRIORITY_ORDER}, due_date ASC NULLS LAST, created_at DESC`,
      [userId]
    );

    const ids = tasks.rows.map((task: any) => task.id);
    const subtasks = ids.length === 0
      ? { rows: [] as any[] }
      : await pool.query(
        'SELECT * FROM tasks WHERE user_id = $1 AND parent_id = ANY($2::int[]) ORDER BY created_at ASC, id ASC',
        [userId, ids]
      );

    res.json(tasks.rows.map((task: any) => ({
      ...task,
      subtasks: subtasks.rows.filter((sub: any) => sub.parent_id === task.id),
    })));
  } catch (err: any) {
    reportError('Error fetching tasks', err);
    res.status(500).json({ error: 'Failed to fetch tasks' });
  }
}

// POST /api/tasks
export async function createTask(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { title, notes, priority, due_date, parent_id } = req.body;

    if (parent_id) {
      // A subtask belongs to one of this account's top-level tasks.
      const parent = await pool.query(
        'SELECT id FROM tasks WHERE id = $1 AND user_id = $2 AND parent_id IS NULL',
        [parent_id, userId]
      );
      if (parent.rows.length === 0) {
        return res.status(400).json({ error: 'Parent task not found' });
      }
    }

    // A new step means its task is not finished any more, so a done task is
    // reopened in the same statement.
    const result = await pool.query(
      `WITH inserted AS (
         INSERT INTO tasks (user_id, parent_id, title, notes, priority, due_date)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *
       ), reopened AS (
         UPDATE tasks SET status = 'todo', completed_at = NULL, updated_at = NOW()
         WHERE id = $2 AND user_id = $1 AND status = 'done'
       )
       SELECT * FROM inserted`,
      [userId, parent_id || null, title, notes || null, priority, due_date || null]
    );
    res.status(201).json({ ...result.rows[0], subtasks: [] });
  } catch (err: any) {
    reportError('Error creating task', err);
    res.status(500).json({ error: 'Failed to create task' });
  }
}

// PUT /api/tasks/:id
export async function updateTask(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { title, notes, priority, due_date, status } = req.body;

    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    const set = (column: string, value: unknown) => {
      params.push(value);
      setClauses.push(`${column} = $${params.length}`);
    };
    if (title !== undefined) set('title', title);
    if (notes !== undefined) set('notes', notes || null);
    if (priority !== undefined) set('priority', priority);
    if (due_date !== undefined) set('due_date', due_date || null);
    if (status !== undefined) {
      set('status', status);
      setClauses.push(status === 'done' ? 'completed_at = NOW()' : 'completed_at = NULL');
    }

    params.push(id, userId);
    const idParam = `$${params.length - 1}`;
    const userParam = `$${params.length}`;
    // Keep a task and its steps consistent, in the same statement: finishing a
    // task finishes its steps, and reopening a step reopens its task.
    let cascade = '';
    if (status === 'done') {
      cascade = `, closed AS (
           UPDATE tasks SET status = 'done', completed_at = NOW(), updated_at = NOW()
           WHERE parent_id IN (SELECT id FROM updated) AND user_id = ${userParam} AND status <> 'done'
         )`;
    } else if (status !== undefined) {
      cascade = `, reopened AS (
           UPDATE tasks SET status = 'todo', completed_at = NULL, updated_at = NOW()
           WHERE id IN (SELECT parent_id FROM updated WHERE parent_id IS NOT NULL)
             AND user_id = ${userParam} AND status = 'done'
         )`;
    }

    const result = await pool.query(
      `WITH updated AS (
         UPDATE tasks SET ${setClauses.join(', ')} WHERE id = ${idParam} AND user_id = ${userParam} RETURNING *
       )${cascade}
       SELECT * FROM updated`,
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json(result.rows[0]);
  } catch (err: any) {
    reportError('Error updating task', err);
    res.status(500).json({ error: 'Failed to update task' });
  }
}

// DELETE /api/tasks/:id — its subtasks go with it.
export async function deleteTask(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query('DELETE FROM tasks WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json({ message: 'Task deleted', id: parseInt(id) });
  } catch (err: any) {
    reportError('Error deleting task', err);
    res.status(500).json({ error: 'Failed to delete task' });
  }
}
