import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { icon } from '../../icons.js';
import { addDays, formatDate, todayString } from '../../utils/date.js';
import { createViewModal, removeViewModals } from '../../utils/view-modal.js';
import type { Task, TaskPriority, TaskStatus } from './types.js';

const PRIORITIES: { key: TaskPriority; label: string }[] = [
  { key: 'urgent', label: 'Urgent' },
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
];
const PRIORITY_BADGE: Record<TaskPriority, string> = {
  urgent: 'badge badge-negative',
  high: 'badge badge-warning',
  medium: 'badge',
  low: 'badge badge-muted',
};

type Tab = 'today' | 'upcoming' | 'open' | 'done';

export const renderTasks = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  removeViewModals();

  container.innerHTML = `
    <div id="tasks-root" style="display: contents;">
      <div class="page-header">
        <div>
          <h2 class="page-title">Tasks</h2>
          <p class="page-subtitle">Small errands and big projects, with the urgent ones on top.</p>
        </div>
      </div>

      <section class="card">
        <form id="task-add" class="add-bar task-add" autocomplete="off">
          <input type="text" id="add-title" class="form-input add-name" placeholder="Add a task" aria-label="Task title" maxlength="200" required />
          <select id="add-priority" class="form-select add-priority" aria-label="Priority">
            ${PRIORITIES.map((p) => `<option value="${p.key}"${p.key === 'medium' ? ' selected' : ''}>${p.label}</option>`).join('')}
          </select>
          <input type="date" id="add-due" class="form-input add-due" aria-label="Due date" />
          <button type="submit" class="btn btn-primary">${icon('add')}Add</button>
        </form>
      </section>

      <section class="card">
        <div class="segmented scroll" id="task-tabs" style="margin-bottom: var(--space-md);">
          <button type="button" data-tab="today">Today</button>
          <button type="button" data-tab="upcoming">Upcoming</button>
          <button type="button" data-tab="open">All open</button>
          <button type="button" data-tab="done">Done</button>
        </div>
        <div id="task-list" class="rows"><div class="empty-state">Loading…</div></div>
      </section>
    </div>
  `;

  const root = document.getElementById('tasks-root')!;
  const alive = () => root.isConnected;
  const today = todayString();
  let tab: Tab = 'today';
  let openTasks: Task[] = [];
  let doneTasks: Task[] = [];
  const expanded = new Set<number>();

  // ── Edit dialog ────────────────────────────────────────────────────────────
  const modal = createViewModal({
    title: 'Edit task',
    form: true,
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="edit-title">Title</label>
        <input type="text" id="edit-title" class="form-input" maxlength="200" required />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="edit-priority">Priority</label>
          <select id="edit-priority" class="form-select">${PRIORITIES.map((p) => `<option value="${p.key}">${p.label}</option>`).join('')}</select>
        </div>
        <div class="form-group">
          <label class="form-label" for="edit-due">Due date</label>
          <input type="date" id="edit-due" class="form-input" />
        </div>
      </div>
      <div class="form-group" id="edit-status-group">
        <label class="form-label" for="edit-status">Status</label>
        <select id="edit-status" class="form-select">
          <option value="todo">To do</option>
          <option value="doing">In progress</option>
          <option value="done">Done</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label" for="edit-notes">Notes (optional)</label>
        <textarea id="edit-notes" class="form-input" rows="3" maxlength="2000"></textarea>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    `,
  });
  let editing: Task | null = null;
  const el = <T extends HTMLElement>(id: string) => modal.body.querySelector<T>(`#${id}`)!;

  const openEdit = (task: Task) => {
    editing = task;
    modal.setTitle(task.parent_id ? 'Edit subtask' : 'Edit task');
    el<HTMLInputElement>('edit-title').value = task.title;
    el<HTMLSelectElement>('edit-priority').value = task.priority;
    el<HTMLInputElement>('edit-due').value = task.due_date ?? '';
    el<HTMLSelectElement>('edit-status').value = task.status;
    el<HTMLTextAreaElement>('edit-notes').value = task.notes ?? '';
    modal.open();
    el<HTMLInputElement>('edit-title').focus();
  };

  modal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!editing) return;
    try {
      await api.updateTask(editing.id, {
        title: el<HTMLInputElement>('edit-title').value.trim(),
        priority: el<HTMLSelectElement>('edit-priority').value as TaskPriority,
        due_date: el<HTMLInputElement>('edit-due').value || null,
        status: el<HTMLSelectElement>('edit-status').value as TaskStatus,
        notes: el<HTMLTextAreaElement>('edit-notes').value.trim() || null,
      });
      modal.close();
      showToast('Task updated', 'success');
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save task', 'error');
    }
  });

  // ── Rendering ──────────────────────────────────────────────────────────────
  const dueBadge = (task: Task) => {
    if (!task.due_date || task.status === 'done') return '';
    if (task.due_date < today) return `<span class="badge badge-negative">Overdue · ${formatDate(task.due_date, { month: 'short', day: 'numeric' })}</span>`;
    if (task.due_date === today) return '<span class="badge badge-warning">Due today</span>';
    if (task.due_date === addDays(today, 1)) return '<span class="badge">Due tomorrow</span>';
    return `<span class="muted">Due ${formatDate(task.due_date, { month: 'short', day: 'numeric' })}</span>`;
  };

  const subtaskRow = (sub: Task) => `
    <div class="subtask ${sub.status === 'done' ? 'done' : ''}" data-id="${sub.id}">
      <button type="button" class="check check-sm ${sub.status === 'done' ? 'done' : ''}" data-action="toggle" aria-label="${sub.status === 'done' ? 'Reopen' : 'Complete'} ${escapeHtml(sub.title)}">${icon('check', 14)}</button>
      <span class="subtask-title">${escapeHtml(sub.title)}</span>
      ${sub.due_date && sub.status !== 'done' ? dueBadge(sub) : ''}
      <button type="button" class="icon-btn" data-action="edit" aria-label="Edit ${escapeHtml(sub.title)}" title="Edit">${icon('edit', 16)}</button>
      <button type="button" class="icon-btn danger" data-action="delete" aria-label="Delete ${escapeHtml(sub.title)}" title="Delete">${icon('trash', 16)}</button>
    </div>`;

  const taskRow = (task: Task) => {
    const done = task.status === 'done';
    const total = task.subtasks.length;
    const finished = task.subtasks.filter((sub) => sub.status === 'done').length;
    const isOpen = expanded.has(task.id);
    return `
      <div class="task ${done ? 'done' : ''}" data-id="${task.id}">
        <div class="row has-actions ${done ? 'done' : ''}">
          <button type="button" class="check ${done ? 'done' : ''}" data-action="toggle" aria-label="${done ? 'Reopen' : 'Complete'} ${escapeHtml(task.title)}">${icon('check')}</button>
          <div>
            <div class="row-title">${escapeHtml(task.title)}</div>
            <div class="row-meta">
              <span class="${PRIORITY_BADGE[task.priority]}">${PRIORITIES.find((p) => p.key === task.priority)?.label}</span>
              ${task.status === 'doing' ? '<span class="badge badge-positive">In progress</span>' : ''}
              ${dueBadge(task)}
              ${total > 0 ? `<span>${finished} of ${total} steps</span>` : ''}
            </div>
            ${total > 0 ? `<div class="progress task-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${finished}"><span class="${finished === total ? 'good' : ''}" style="width: ${(finished / total) * 100}%"></span></div>` : ''}
            ${task.notes ? `<div class="row-meta task-notes">${escapeHtml(task.notes)}</div>` : ''}
          </div>
          <div class="row-end">
            <button type="button" class="icon-btn" data-action="steps" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Hide' : 'Show'} steps for ${escapeHtml(task.title)}" title="Steps">${icon('tasks')}</button>
            <button type="button" class="icon-btn" data-action="edit" aria-label="Edit ${escapeHtml(task.title)}" title="Edit">${icon('edit')}</button>
            <button type="button" class="icon-btn danger" data-action="delete" aria-label="Delete ${escapeHtml(task.title)}" title="Delete">${icon('trash')}</button>
          </div>
        </div>
        ${isOpen ? `
          <div class="subtasks">
            ${task.subtasks.map(subtaskRow).join('')}
            ${done ? '' : `
              <form class="subtask-add" data-parent="${task.id}" autocomplete="off">
                <input type="text" class="form-input" placeholder="Add a step" aria-label="Add a step to ${escapeHtml(task.title)}" maxlength="200" required />
                <button type="submit" class="btn btn-secondary btn-sm">${icon('add', 14)}Add step</button>
              </form>`}
          </div>` : ''}
      </div>`;
  };

  const visible = (): Task[] => {
    if (tab === 'done') return doneTasks;
    if (tab === 'today') return openTasks.filter((t) => t.due_date !== null && t.due_date <= today);
    if (tab === 'upcoming') return openTasks.filter((t) => t.due_date !== null && t.due_date > today);
    return openTasks;
  };

  const emptyText: Record<Tab, string> = {
    today: 'Nothing due today. Add a task, or look under Upcoming.',
    upcoming: 'No tasks with a later due date.',
    open: 'No open tasks. Add one above.',
    done: 'Nothing finished yet.',
  };

  const render = () => {
    if (!alive()) return;
    root.querySelectorAll<HTMLElement>('#task-tabs button').forEach((button) => {
      button.classList.toggle('active', button.dataset.tab === tab);
    });
    const counts: Record<Tab, number | null> = {
      today: openTasks.filter((t) => t.due_date !== null && t.due_date <= today).length,
      upcoming: openTasks.filter((t) => t.due_date !== null && t.due_date > today).length,
      open: openTasks.length,
      done: null,
    };
    root.querySelectorAll<HTMLElement>('#task-tabs button').forEach((button) => {
      const key = button.dataset.tab as Tab;
      const label = { today: 'Today', upcoming: 'Upcoming', open: 'All open', done: 'Done' }[key];
      button.textContent = counts[key] ? `${label} (${counts[key]})` : label;
    });
    const rows = visible();
    root.querySelector('#task-list')!.innerHTML = rows.length === 0
      ? `<div class="empty-state">${emptyText[tab]}</div>`
      : rows.map(taskRow).join('');
  };

  const load = async () => {
    try {
      const [open, done] = await Promise.all([api.getTasks('open'), api.getTasks('done')]);
      if (!alive()) return;
      openTasks = open;
      doneTasks = done;
      render();
    } catch {
      showToast('Failed to load tasks', 'error');
    }
  };

  const findTask = (id: number): Task | undefined => {
    for (const task of [...openTasks, ...doneTasks]) {
      if (task.id === id) return task;
      const sub = task.subtasks.find((s) => s.id === id);
      if (sub) return sub;
    }
    return undefined;
  };

  // ── Actions ────────────────────────────────────────────────────────────────
  root.querySelector('#task-tabs')!.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (!button) return;
    tab = button.dataset.tab as Tab;
    render();
  });

  root.querySelector('#task-list')!.addEventListener('click', async (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    const holder = button?.closest<HTMLElement>('[data-id]');
    if (!button || !holder) return;
    const task = findTask(Number(holder.dataset.id));
    if (!task) return;

    try {
      if (button.dataset.action === 'steps') {
        if (expanded.has(task.id)) expanded.delete(task.id);
        else expanded.add(task.id);
        render();
      } else if (button.dataset.action === 'edit') {
        openEdit(task);
      } else if (button.dataset.action === 'toggle') {
        const finishing = task.status !== 'done';
        await api.updateTask(task.id, { status: finishing ? 'done' : 'todo' });
        if (finishing && !task.parent_id) showToast('Task completed', 'success');
        await load();
      } else if (button.dataset.action === 'delete') {
        const steps = task.subtasks.length;
        if (!confirm(steps > 0 ? `Delete "${task.title}" and its ${steps} steps?` : `Delete "${task.title}"?`)) return;
        await api.deleteTask(task.id);
        showToast('Task deleted', 'success');
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Something went wrong', 'error');
    }
  });

  root.querySelector('#task-list')!.addEventListener('submit', async (e) => {
    const form = (e.target as HTMLElement).closest<HTMLFormElement>('.subtask-add');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector<HTMLInputElement>('input')!;
    const title = input.value.trim();
    if (!title) return;
    try {
      await api.createTask({ title, parent_id: Number(form.dataset.parent) });
      await load();
      root.querySelector<HTMLInputElement>(`.subtask-add[data-parent="${form.dataset.parent}"] input`)?.focus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add step', 'error');
    }
  });

  root.querySelector('#task-add')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const titleEl = root.querySelector<HTMLInputElement>('#add-title')!;
    const title = titleEl.value.trim();
    if (!title) return;
    const due = root.querySelector<HTMLInputElement>('#add-due')!;
    try {
      await api.createTask({
        title,
        priority: root.querySelector<HTMLSelectElement>('#add-priority')!.value as TaskPriority,
        due_date: due.value || null,
      });
      // Show the tab the new task will appear on, so it is not added out of sight.
      const dueDate = due.value;
      if (!dueDate) tab = 'open';
      else tab = dueDate <= today ? 'today' : 'upcoming';
      titleEl.value = '';
      due.value = '';
      titleEl.focus();
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add task', 'error');
    }
  });

  await load();
  // Open on whichever tab has something in it.
  if (alive() && visible().length === 0 && openTasks.length > 0) {
    tab = 'open';
    render();
  }
};
