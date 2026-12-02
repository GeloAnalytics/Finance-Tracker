// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../main.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../../main.js';
import { mockApi } from '../../demo/mock-api';
import { addDays, todayString } from '../../utils/date';
import { $, $$, fill, openDialog, setupDemoPage, submit, text, until } from '../../test/dom';
import { renderTasks } from './view';

const toast = vi.mocked(showToast);
const titles = () => $$('#task-list .task > .row .row-title').map(text);
const task = (title: string) => {
  const found = $$('#task-list .task').find((t) => text($('.row > div > .row-title', t)) === title);
  if (!found) throw new Error(`No task ${title}`);
  return found;
};
const tab = (name: string) => $$('#task-tabs button').find((b) => text(b).startsWith(name))!;
const activeTab = () => text($('#task-tabs button.active'));

beforeEach(async () => {
  setupDemoPage();
  toast.mockClear();
  await renderTasks();
  await until(() => expect(titles().length).toBeGreaterThan(0));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('tasks page', () => {
  it('opens on Today: due today and overdue, urgent first, with counts on every tab', () => {
    expect(activeTab()).toBe('Today (2)');
    expect(titles()).toEqual(['Pay the electric bill', 'Water the plants']);
    expect(text(task('Pay the electric bill'))).toContain('Urgent');
    expect(text(task('Pay the electric bill'))).toContain('Due today');
    expect(text(task('Water the plants'))).toMatch(/Overdue/);
    expect($$('#task-tabs button').map(text)).toEqual(['Today (2)', 'Upcoming (2)', 'All open (5)', 'Done']);
  });

  it('switches between tabs', () => {
    tab('Upcoming').click();
    expect(titles()).toEqual(['Renew passport', 'Call the dentist']);
    tab('All open').click();
    expect(titles()).toEqual(['Pay the electric bill', 'Renew passport', 'Call the dentist', 'Water the plants', 'Clean out the garage']);
    tab('Done').click();
    expect(titles()).toEqual(['Reply to landlord']);
  });

  it('shows a new task on the tab it belongs to', async () => {
    fill($('#add-title'), 'Buy a birthday gift');
    fill($('#add-priority'), 'high');
    submit($('#task-add'));
    await until(() => expect(titles()).toContain('Buy a birthday gift'));
    expect(activeTab()).toBe('All open (6)');

    fill($('#add-title'), 'Renew car registration');
    fill($('#add-due'), addDays(todayString(), 20));
    submit($('#task-add'));
    await until(() => expect(titles()).toContain('Renew car registration'));
    expect(activeTab()).toBe('Upcoming (3)');
    expect($<HTMLInputElement>('#add-title').value).toBe('');
    expect($<HTMLInputElement>('#add-due').value).toBe('');
  });

  it('shows the steps of a big task and adds one', async () => {
    tab('All open').click();
    const passport = task('Renew passport');
    expect(text(passport)).toContain('1 of 3 steps');
    expect($('.progress', passport).getAttribute('aria-valuenow')).toBe('1');
    $('[data-action="steps"]', passport).click();
    expect($$('.subtask-title', task('Renew passport')).map(text))
      .toEqual(['Book appointment online', 'Get ID photos taken', 'Fill in the application form']);

    const form = $('.subtask-add', task('Renew passport'));
    fill($('input', form), 'Pay the fee');
    submit(form);
    await until(() => expect(text(task('Renew passport'))).toContain('1 of 4 steps'));
    expect($$('.subtask-title', task('Renew passport')).map(text)).toContain('Pay the fee');
    expect(document.activeElement).toBe($('.subtask-add input', task('Renew passport')));
  });

  it('ticks a step off and updates the progress', async () => {
    tab('All open').click();
    $('[data-action="steps"]', task('Renew passport')).click();
    const step = $$('.subtask', task('Renew passport')).find((s) => text(s).includes('Get ID photos taken'))!;
    $('[data-action="toggle"]', step).click();
    await until(() => expect(text(task('Renew passport'))).toContain('2 of 3 steps'));
  });

  it('completes a task and finds it under Done', async () => {
    $('[data-action="toggle"]', task('Pay the electric bill')).click();
    await until(() => expect(titles()).toEqual(['Water the plants']));
    expect(toast).toHaveBeenCalledWith('Task completed', 'success');
    tab('Done').click();
    expect(titles()).toEqual(['Pay the electric bill', 'Reply to landlord']);
    $('[data-action="toggle"]', task('Pay the electric bill')).click();
    await until(() => expect(titles()).toEqual(['Reply to landlord']));
  });

  it('edits priority and status in the dialog', async () => {
    $('[data-action="edit"]', task('Water the plants')).click();
    const dialog = openDialog();
    expect($<HTMLInputElement>('#edit-title', dialog).value).toBe('Water the plants');
    fill($('#edit-priority', dialog), 'urgent');
    fill($('#edit-status', dialog), 'doing');
    fill($('#edit-notes', dialog), 'Use the rain barrel');
    submit($('form', dialog));
    await until(() => expect(text(task('Water the plants'))).toContain('In progress'));
    expect(text(task('Water the plants'))).toContain('Urgent');
    expect(text(task('Water the plants'))).toContain('Use the rain barrel');
  });

  it('asks before deleting, and keeps the task when the answer is no', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    $('[data-action="delete"]', task('Water the plants')).click();
    expect(window.confirm).toHaveBeenCalledWith('Delete "Water the plants"?');
    expect(titles()).toContain('Water the plants');

    tab('All open').click();
    vi.stubGlobal('confirm', vi.fn(() => true));
    $('[data-action="delete"]', task('Renew passport')).click();
    expect(window.confirm).toHaveBeenCalledWith('Delete "Renew passport" and its 3 steps?');
    await until(() => expect(titles()).not.toContain('Renew passport'));
  });

  it('reports a failed save', async () => {
    vi.spyOn(mockApi, 'updateTask').mockRejectedValueOnce(new Error('Task not found'));
    $('[data-action="toggle"]', task('Water the plants')).click();
    await until(() => expect(toast).toHaveBeenCalledWith('Task not found', 'error'));
  });

  it('shows titles as text, never as markup', async () => {
    fill($('#add-title'), '<b onmouseover="alert(1)">bold</b>');
    submit($('#task-add'));
    await until(() => expect(titles()).toContain('<b onmouseover="alert(1)">bold</b>'));
    expect($$('#task-list b')).toHaveLength(0);
  });
});
