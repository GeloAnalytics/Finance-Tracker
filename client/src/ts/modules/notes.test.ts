// @vitest-environment happy-dom
// The Notes page against the demo API, and the Budget planner page with it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../main.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../main.js';
import { $, fill, submit, text, until } from '../test/dom';
import { findLinks, linkify } from './notes/links';
import { renderNotes } from './notes/view';
import { renderPlanner } from './planner/view';

describe('links in a note', () => {
  it('links web addresses without the punctuation around them', () => {
    expect(findLinks('See https://a.example/x?y=1, or (www.b.example).').map((l) => l.href))
      .toEqual(['https://a.example/x?y=1', 'https://www.b.example']);
  });

  it('never turns anything else into markup', () => {
    const html = linkify('<img src=x onerror=1> javascript:alert(1) https://a.example/"><script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="https://a.example/"');
  });
});

describe('pages', () => {
  beforeEach(async () => {
    sessionStorage.clear();
    sessionStorage.setItem('fw_demo_mode', '1');
    (await import('../demo/mock-store')).getDemoData().sections = {};
    document.body.innerHTML = '<div id="page-container"></div><div id="toast-container"></div>';
    vi.mocked(showToast).mockClear();
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  const titles = () => [...document.querySelectorAll('.note-title')].map(text);
  const editor = () => $('#note-title').closest('.modal-overlay')!;

  it('saves a new note with a file and shows it in the list', async () => {
    await renderNotes();
    $<HTMLButtonElement>('#note-new').click();
    fill($('#note-title'), 'Lease');
    fill($('#note-body'), 'Signed copy, see https://example.com/lease');
    const input = $<HTMLInputElement>('#note-input');
    Object.defineProperty(input, 'files', { value: [new File(['hello'], 'lease.pdf', { type: 'application/pdf' })], configurable: true });
    input.dispatchEvent(new Event('change'));
    await until(() => expect(text($('#note-files'))).toContain('lease.pdf'));
    submit($<HTMLFormElement>('#note-title').closest('form')!);

    await until(() => expect(titles()).toContain('Lease'));
    expect(editor().classList.contains('hidden')).toBe(true);
    const card = [...document.querySelectorAll('.note-card')].find((c) => text(c).includes('Lease'))!;
    expect(card.querySelector('.note-preview a')?.getAttribute('href')).toBe('https://example.com/lease');
    expect(card.querySelector('.note-chip')?.textContent).toContain('lease.pdf');
  });

  it('asks before throwing away what was typed', async () => {
    await renderNotes();
    $<HTMLButtonElement>('#note-new').click();
    fill($('#note-title'), 'Half written');
    vi.mocked(confirm).mockReturnValueOnce(false);
    $<HTMLButtonElement>('.modal-overlay:not(.hidden) .modal-header [data-modal-close]').click();
    expect(editor().classList.contains('hidden')).toBe(false);
    $<HTMLButtonElement>('.modal-overlay:not(.hidden) .modal-header [data-modal-close]').click();
    expect(editor().classList.contains('hidden')).toBe(true);
  });

  it('shows the month ahead and takes a new planned line', async () => {
    await renderPlanner();
    await until(() => expect(text($('#plan-body'))).toContain('Planned spending'));
    fill($('.plan-add[data-kind="expense"] [name="name"]'), 'School fees <b>');
    fill($('.plan-add[data-kind="expense"] [name="amount"]'), '4200');
    submit($<HTMLFormElement>('.plan-add[data-kind="expense"]'));
    await until(() => expect(text($('#plan-body'))).toContain('School fees <b>'));
    expect($('#plan-body').querySelector('b')).toBeNull();
  });
});
