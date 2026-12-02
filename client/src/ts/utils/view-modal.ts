import { icon } from '../icons.js';
import { escapeHtml } from './sanitize.js';

export interface ViewModal {
  overlay: HTMLElement;
  /** The element that holds the body markup (a <form> when `form` was set). */
  body: HTMLElement;
  setTitle(title: string): void;
  open(): void;
  close(): void;
}

/**
 * A dialog mounted on <body>, outside #page-container, so it stays pinned to the
 * viewport. The `view-modal` class lets the router remove it when the page
 * changes, and the standard `modal-overlay` / `hidden` pair lets the Android
 * back button close it.
 */
export function createViewModal(options: { title: string; bodyHtml: string; form?: boolean; wide?: boolean }): ViewModal {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay view-modal hidden';
  const tag = options.form ? 'form' : 'div';
  overlay.innerHTML = `
    <div class="modal-content" role="dialog" aria-modal="true"${options.wide ? ' style="width: min(680px, 100%);"' : ''}>
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(options.title)}</h3>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">${icon('close')}</button>
      </div>
      <${tag} class="modal-body" data-modal-body>${options.bodyHtml}</${tag}>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => overlay.classList.add('hidden');
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target === overlay || target.closest('[data-modal-close]')) close();
  });

  return {
    overlay,
    body: overlay.querySelector<HTMLElement>('[data-modal-body]')!,
    setTitle: (title) => {
      const heading = overlay.querySelector('.modal-title');
      if (heading) heading.textContent = title;
    },
    open: () => overlay.classList.remove('hidden'),
    close,
  };
}

/** Removes dialogs left over from an earlier visit to a page. */
export function removeViewModals(): void {
  document.querySelectorAll('.view-modal').forEach((modal) => modal.remove());
}
