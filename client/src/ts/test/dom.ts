// Helpers for view tests that run in happy-dom (`// @vitest-environment happy-dom`).
// Views are rendered in demo mode, so they talk to the in-browser mock API.
import { vi } from 'vitest';
import { getDemoData } from '../demo/mock-store';

/** A fresh page shell and demo data, as the app would have after "Try Live Demo". */
export function setupDemoPage(): void {
  sessionStorage.clear();
  sessionStorage.setItem('fw_demo_mode', '1');
  document.body.innerHTML = '<main id="main-content"><div id="page-container"></div></main><div id="toast-container"></div>';
  // The demo store caches across tests in a file; give every test fresh module data.
  getDemoData().sections = {};
}

export const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T => {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`No element matches ${selector}`);
  return found;
};

export const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] =>
  [...root.querySelectorAll<T>(selector)];

/** Waits until the check stops throwing, the way a user waits for the screen. */
export const until = <T>(check: () => T): Promise<T> => vi.waitFor(check, { timeout: 3000, interval: 20 });

export function fill(element: Element, value: string): void {
  const input = element as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function submit(form: Element): void {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

export function pressKey(target: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** The open dialog (view modals are mounted on <body> and toggled with `hidden`). */
export const openDialog = (): HTMLElement => {
  const open = $$('.view-modal').filter((m) => !m.classList.contains('hidden'));
  if (open.length !== 1) throw new Error(`Expected one open dialog, found ${open.length}`);
  return open[0];
};

export const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
