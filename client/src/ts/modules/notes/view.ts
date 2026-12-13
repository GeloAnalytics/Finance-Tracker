import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { saveBlobFile } from '../../platform.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { icon } from '../../icons.js';
import { formatDate, toDateString } from '../../utils/date.js';
import { createViewModal, removeViewModals } from '../../utils/view-modal.js';
import { anchor, findLinks, linkify } from './links.js';
import { dataUrl, fileSize, isPicture, prepareFile, MAX_FILES_PER_NOTE } from './files.js';
import type { NewFile, Note, NoteAttachment } from './types.js';

const PREVIEW_PICTURES = 4;

export const renderNotes = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  removeViewModals();

  container.innerHTML = `
    <div id="notes-root" style="display: contents;">
      <div class="page-header">
        <div>
          <h2 class="page-title">Notes</h2>
          <p class="page-subtitle">Things to remember, with their links, pictures and files.</p>
        </div>
        <button type="button" class="btn btn-primary" id="note-new">${icon('add')}New note</button>
      </div>
      <input type="search" id="note-search" class="form-input" placeholder="Search notes" aria-label="Search notes" maxlength="100" />
      <div id="note-list" class="note-grid"><div class="empty-state">Loading…</div></div>
    </div>
  `;

  const root = document.getElementById('notes-root')!;
  const alive = () => root.isConnected;
  let notes: Note[] = [];
  let search = '';
  /** Pictures already fetched, by attachment id. */
  const pictures = new Map<number, Promise<string>>();

  const picture = (file: NoteAttachment): Promise<string> => {
    let url = pictures.get(file.id);
    if (!url) {
      // The server sends every file as plain bytes, so the type is put back here.
      url = api.getAttachment(file.note_id, file.id).then((blob) => dataUrl(blob.slice(0, blob.size, file.mime_type)));
      url.catch(() => pictures.delete(file.id));
      pictures.set(file.id, url);
    }
    return url;
  };
  const showPictures = (scope: ParentNode, files: NoteAttachment[]) => {
    scope.querySelectorAll<HTMLImageElement>('img[data-file]').forEach(async (img) => {
      const file = files.find((f) => f.id === Number(img.dataset.file));
      if (!file) return;
      try {
        img.src = await picture(file);
      } catch {
        img.alt = `${file.name} could not be loaded`;
      }
    });
  };

  const download = async (file: NoteAttachment) => {
    try {
      const blob = await api.getAttachment(file.note_id, file.id);
      await saveBlobFile(file.name, blob.slice(0, blob.size, file.mime_type));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not open the file', 'error');
    }
  };

  // ── Writing a note ─────────────────────────────────────────────────────────
  /** The note being edited; null for one not saved yet. */
  let editing: Note | null = null;
  let pending: (NewFile & { preview?: string })[] = [];
  const removed = new Set<number>();
  let saving = false;

  const editor = createViewModal({
    title: 'New note',
    form: true,
    wide: true,
    canClose: () => !dirty() || confirm('Close without saving your changes?'),
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="note-title">Title</label>
        <input type="text" id="note-title" class="form-input" maxlength="200" />
      </div>
      <div class="form-group">
        <label class="form-label" for="note-body">Note</label>
        <textarea id="note-body" class="form-input note-body" rows="8" maxlength="20000" placeholder="Write here. Pasted web addresses become links."></textarea>
        <div id="note-links" class="note-links"></div>
      </div>
      <div class="form-group">
        <span class="form-label">Pictures and files</span>
        <div id="note-pictures" class="note-pictures"></div>
        <div id="note-files" class="rows"></div>
        <button type="button" class="btn btn-secondary note-attach" id="note-attach">${icon('attach')}Add picture or file</button>
        <input type="file" id="note-input" multiple hidden />
        <p class="form-hint">Up to ${MAX_FILES_PER_NOTE} per note, 3 MB each. Large photos are made smaller.</p>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost note-delete" id="note-delete">${icon('trash')}Delete</button>
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary" id="note-save">Save note</button>
      </div>
    `,
  });
  const el = <T extends HTMLElement>(id: string) => editor.body.querySelector<T>(`#${id}`)!;
  const title = () => el<HTMLInputElement>('note-title').value.trim();
  const body = () => el<HTMLTextAreaElement>('note-body').value;
  const textChanged = () => title() !== (editing?.title ?? '') || body() !== (editing?.body ?? '');
  const dirty = () => textChanged() || pending.length > 0 || removed.size > 0;
  const kept = () => (editing?.attachments ?? []).filter((f) => !removed.has(f.id));

  // ── A picture on its own ───────────────────────────────────────────────────
  // Made after the editor so that it opens on top of it.
  const viewer = createViewModal({
    title: 'Picture',
    wide: true,
    bodyHtml: `
      <img class="note-full" alt="" />
      <div class="form-actions"><button type="button" class="btn btn-secondary">${icon('download')}Save a copy</button></div>
    `,
  });
  let viewing: NoteAttachment | null = null;
  const openPicture = async (file: NoteAttachment) => {
    viewing = file;
    viewer.setTitle(file.name);
    const img = viewer.body.querySelector('img')!;
    img.removeAttribute('src');
    img.alt = file.name;
    viewer.open();
    try {
      const url = await picture(file);
      if (viewing === file) img.src = url;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not open the picture', 'error');
    }
  };
  viewer.body.querySelector('button')!.addEventListener('click', () => {
    if (viewing) void download(viewing);
  });

  const renderLinks = () => {
    el('note-links').innerHTML = findLinks(body()).map(anchor).join('');
  };

  const renderFiles = () => {
    const saved = kept();
    const remove = (key: string, name: string) =>
      `<button type="button" class="icon-btn danger" data-remove="${key}" aria-label="Remove ${escapeHtml(name)}" title="Remove">${icon('close', 16)}</button>`;
    const thumbs = [
      ...saved.filter((f) => isPicture(f.mime_type)).map((f) => `
        <figure class="note-picture">
          <button type="button" data-open="${f.id}" aria-label="Open ${escapeHtml(f.name)}"><img data-file="${f.id}" alt="${escapeHtml(f.name)}" /></button>
          ${remove(`saved:${f.id}`, f.name)}
        </figure>`),
      ...pending.map((f, i) => (!f.preview ? '' : `
        <figure class="note-picture">
          <img src="${escapeHtml(f.preview)}" alt="${escapeHtml(f.name)}" />
          ${remove(`new:${i}`, f.name)}
        </figure>`)),
    ];
    const rows = [
      ...saved.filter((f) => !isPicture(f.mime_type)).map((f) => `
        <div class="row">
          <span class="tile">${icon('file')}</span>
          <div><div class="row-title">${escapeHtml(f.name)}</div><div class="row-meta">${fileSize(f.size)}</div></div>
          <div class="row-end">
            <button type="button" class="icon-btn" data-download="${f.id}" aria-label="Download ${escapeHtml(f.name)}" title="Download">${icon('download', 16)}</button>
            ${remove(`saved:${f.id}`, f.name)}
          </div>
        </div>`),
      ...pending.map((f, i) => (f.preview ? '' : `
        <div class="row">
          <span class="tile">${icon('file')}</span>
          <div><div class="row-title">${escapeHtml(f.name)}</div><div class="row-meta">${fileSize(f.blob.size)} · added when you save</div></div>
          <div class="row-end">${remove(`new:${i}`, f.name)}</div>
        </div>`)),
    ];
    el('note-pictures').innerHTML = thumbs.join('');
    el('note-files').innerHTML = rows.join('');
    showPictures(el('note-pictures'), saved);
  };

  const openEditor = (note: Note | null) => {
    editing = note;
    pending = [];
    removed.clear();
    editor.setTitle(note ? 'Edit note' : 'New note');
    el<HTMLInputElement>('note-title').value = note?.title ?? '';
    el<HTMLTextAreaElement>('note-body').value = note?.body ?? '';
    el('note-delete').classList.toggle('hidden', !note);
    renderLinks();
    renderFiles();
    editor.open();
    if (!note) el<HTMLInputElement>('note-title').focus();
  };

  const addFiles = async (files: File[]) => {
    for (const file of files) {
      if (kept().length + pending.length >= MAX_FILES_PER_NOTE) {
        showToast(`A note holds up to ${MAX_FILES_PER_NOTE} files`, 'error');
        break;
      }
      try {
        const ready = await prepareFile(file);
        pending.push({ ...ready, preview: isPicture(ready.type) ? await dataUrl(ready.blob) : undefined });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not add that file', 'error');
      }
    }
    renderFiles();
  };

  /** Closes the editor without asking about changes. */
  const finish = () => {
    pending = [];
    removed.clear();
    el<HTMLInputElement>('note-title').value = editing?.title ?? '';
    el<HTMLTextAreaElement>('note-body').value = editing?.body ?? '';
    editor.close();
  };

  const save = async () => {
    if (saving) return;
    if (!title() && !body().trim() && !kept().length && !pending.length) {
      showToast('Write something or add a file first', 'error');
      return;
    }
    saving = true;
    el<HTMLButtonElement>('note-save').disabled = true;
    try {
      // Each step is recorded as it succeeds, so saving again after a failure
      // does only what is left.
      if (!editing) {
        editing = await api.createNote({ title: title(), body: body() });
      } else if (textChanged()) {
        const changed = await api.updateNote(editing.id, { title: title(), body: body() });
        editing = { ...editing, ...changed, attachments: editing.attachments };
      }
      const note: Note = editing;
      for (const id of [...removed]) {
        await api.deleteAttachment(note.id, id);
        note.attachments = note.attachments.filter((f) => f.id !== id);
        removed.delete(id);
      }
      while (pending.length) {
        const added = await api.addAttachment(note.id, pending[0]);
        const preview = pending[0].preview;
        if (preview) pictures.set(added.id, Promise.resolve(preview));
        note.attachments.push(added);
        pending.shift();
      }
      finish();
      showToast('Note saved', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save the note', 'error');
      renderFiles();
    } finally {
      saving = false;
      el<HTMLButtonElement>('note-save').disabled = false;
      if (alive()) await load();
    }
  };

  editor.body.addEventListener('submit', (e) => {
    e.preventDefault();
    void save();
  });
  el('note-body').addEventListener('input', renderLinks);
  el('note-body').addEventListener('paste', (e) => {
    const files = [...((e as ClipboardEvent).clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
  });
  el('note-attach').addEventListener('click', () => el<HTMLInputElement>('note-input').click());
  el<HTMLInputElement>('note-input').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    void addFiles(files);
  });
  editor.body.addEventListener('click', async (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!button) return;
    const saved = (id?: string) => editing?.attachments.find((f) => f.id === Number(id));
    if (button.dataset.remove) {
      const [kind, value] = button.dataset.remove.split(':');
      if (kind === 'saved') removed.add(Number(value));
      else pending.splice(Number(value), 1);
      renderFiles();
    } else if (button.dataset.open) {
      const file = saved(button.dataset.open);
      if (file) void openPicture(file);
    } else if (button.dataset.download) {
      const file = saved(button.dataset.download);
      if (file) void download(file);
    } else if (button.id === 'note-delete' && editing) {
      if (!confirm(`Delete "${editing.title || 'this note'}" and its files?`)) return;
      try {
        await api.deleteNote(editing.id);
        finish();
        showToast('Note deleted', 'success');
        if (alive()) await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to delete the note', 'error');
      }
    }
  });

  // ── The list ───────────────────────────────────────────────────────────────
  const card = (note: Note) => {
    const images = note.attachments.filter((f) => isPicture(f.mime_type));
    const others = note.attachments.filter((f) => !isPicture(f.mime_type));
    const name = note.title || note.body.trim().split('\n')[0].slice(0, 60) || 'Untitled note';
    return `
      <article class="card note-card" data-id="${note.id}">
        <div class="note-head">
          <button type="button" class="note-title" data-action="edit">${escapeHtml(name)}</button>
          <button type="button" class="icon-btn note-pin" data-action="pin" aria-pressed="${note.pinned}" aria-label="${note.pinned ? 'Unpin' : 'Pin'} ${escapeHtml(name)}" title="${note.pinned ? 'Unpin' : 'Pin to the top'}">${icon('pin', 16)}</button>
        </div>
        ${note.body.trim() ? `<div class="note-preview">${linkify(note.body.slice(0, 600))}</div>` : ''}
        ${images.length ? `<div class="note-pictures">${images.slice(0, PREVIEW_PICTURES).map((f) => `
          <button type="button" class="note-picture" data-open="${f.id}" aria-label="Open ${escapeHtml(f.name)}"><img data-file="${f.id}" alt="${escapeHtml(f.name)}" /></button>`).join('')}
          ${images.length > PREVIEW_PICTURES ? `<span class="muted">+${images.length - PREVIEW_PICTURES}</span>` : ''}</div>` : ''}
        ${others.length ? `<div class="chips">${others.map((f) => `
          <button type="button" class="chip note-chip" data-download="${f.id}" title="Download ${escapeHtml(f.name)}">${icon('file', 14)}<span>${escapeHtml(f.name)}</span></button>`).join('')}</div>` : ''}
        <div class="row-meta">${formatDate(toDateString(new Date(note.updated_at)), { month: 'short', day: 'numeric', year: 'numeric' })}</div>
      </article>`;
  };

  const render = () => {
    if (!alive()) return;
    const list = root.querySelector<HTMLElement>('#note-list')!;
    list.innerHTML = notes.length
      ? notes.map(card).join('')
      : `<div class="empty-state">${search ? 'No note matches that.' : 'No notes yet. Start one with New note.'}</div>`;
    showPictures(list, notes.flatMap((n) => n.attachments));
  };

  const load = async () => {
    const wanted = search;
    try {
      const found = await api.getNotes(wanted || undefined);
      // A newer search may have been typed while this one was on its way.
      if (!alive() || wanted !== search) return;
      notes = found;
      render();
    } catch {
      showToast('Failed to load notes', 'error');
    }
  };

  root.querySelector('#note-new')!.addEventListener('click', () => openEditor(null));
  let typing: ReturnType<typeof setTimeout>;
  root.querySelector('#note-search')!.addEventListener('input', (e) => {
    search = (e.target as HTMLInputElement).value.trim();
    clearTimeout(typing);
    typing = setTimeout(() => void load(), 250);
  });
  root.querySelector('#note-list')!.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    const holder = target.closest<HTMLElement>('[data-id]');
    const note = notes.find((n) => n.id === Number(holder?.dataset.id));
    // A link in the preview opens the link, not the note.
    if (!note || target.closest('a')) return;
    const button = target.closest<HTMLElement>('button');
    const file = note.attachments.find((f) => f.id === Number(button?.dataset.open ?? button?.dataset.download));
    if (button?.dataset.open && file) return openPicture(file);
    if (button?.dataset.download && file) return download(file);
    if (button?.dataset.action === 'pin') {
      try {
        await api.updateNote(note.id, { pinned: !note.pinned });
        await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to pin the note', 'error');
      }
      return;
    }
    // Selecting text to copy it should not open the note.
    if (!button && window.getSelection()?.toString()) return;
    openEditor(structuredClone(note));
  });

  await load();
};
