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

let modalCount = 0;

/**
 * A dialog mounted on <body>, outside #page-container, so it stays pinned to the
 * viewport. The `view-modal` class lets the router remove it when the page
 * changes, and the standard `modal-overlay` / `hidden` pair lets the Android
 * back button close it. Escape closes it too, and focus returns to whatever
 * opened it.
 */
export function createViewModal(options: {
  title: string; bodyHtml: string; form?: boolean; wide?: boolean;
  /** Asked before closing; returning false keeps the dialog open. */
  canClose?: () => boolean;
}): ViewModal {
  const titleId = `view-modal-title-${++modalCount}`;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay view-modal hidden';
  const tag = options.form ? 'form' : 'div';
  overlay.innerHTML = `
    <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="${titleId}"${options.wide ? ' style="width: min(680px, 100%);"' : ''}>
      <div class="modal-header">
        <h3 class="modal-title" id="${titleId}">${escapeHtml(options.title)}</h3>
        <button type="button" class="icon-btn" data-modal-close aria-label="Close">${icon('close')}</button>
      </div>
      <${tag} class="modal-body" data-modal-body>${options.bodyHtml}</${tag}>
    </div>
  `;
  document.body.appendChild(overlay);

  let opener: HTMLElement | null = null;
  const close = () => {
    if (overlay.classList.contains('hidden')) return;
    if (options.canClose && !options.canClose()) return;
    overlay.classList.add('hidden');
    if (opener?.isConnected) opener.focus();
    opener = null;
  };
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target === overlay || target.closest('[data-modal-close]')) close();
  });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });

  return {
    overlay,
    body: overlay.querySelector<HTMLElement>('[data-modal-body]')!,
    setTitle: (title) => {
      const heading = overlay.querySelector('.modal-title');
      if (heading) heading.textContent = title;
    },
    open: () => {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      overlay.classList.remove('hidden');
      // Callers usually focus a field next; this covers dialogs that do not.
      if (!overlay.contains(document.activeElement)) {
        overlay.querySelector<HTMLElement>('[data-modal-close]')?.focus();
      }
    },
    close,
  };
}

/** Removes dialogs left over from an earlier visit to a page. */
export function removeViewModals(): void {
  document.querySelectorAll('.view-modal').forEach((modal) => modal.remove());
}
