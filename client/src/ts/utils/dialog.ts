import { escapeHtml } from './sanitize.js';
import { icon } from '../icons.js';

export interface Choice<T> {
  label: string;
  value: T;
  style?: 'primary' | 'secondary';
}

/**
 * A question with more answers than confirm() offers. Resolves to null when the
 * dialog is dismissed (✕, backdrop, Android back button, or navigation).
 */
export function askChoice<T>(title: string, message: string, choices: Choice<T>[]): Promise<T | null> {
  document.getElementById('choice-dialog')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'choice-dialog';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-content" role="dialog" style="max-width: 440px;">
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button type="button" class="icon-btn" data-dismiss aria-label="Close">${icon('close')}</button>
      </div>
      <div class="modal-body">
        <p class="muted">${escapeHtml(message)}</p>
        ${choices.map((c, i) => `<button type="button" class="btn btn-${c.style ?? 'secondary'}" data-choice="${i}">${escapeHtml(c.label)}</button>`).join('')}
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  return new Promise((resolve) => {
    // Anything that hides the overlay counts as dismissing it.
    const observer = new MutationObserver(() => {
      if (overlay.classList.contains('hidden')) finish(null);
    });
    const finish = (value: T | null) => {
      observer.disconnect();
      overlay.remove();
      resolve(value);
    };
    observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });

    overlay.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const index = target.dataset.choice;
      if (index !== undefined) finish(choices[Number(index)].value);
      else if (target === overlay || target.closest('[data-dismiss]')) finish(null);
    });
  });
}
