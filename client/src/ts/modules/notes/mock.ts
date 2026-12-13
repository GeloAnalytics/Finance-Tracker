// Demo-mode notes. Follows server/src/modules/notes.

import { demoSection, saveDemoData } from '../../demo/mock-store.js';
import { dataUrl, MAX_FILES_PER_NOTE, MAX_FILE_BYTES } from './files.js';
import type { NewFile, Note, NoteAttachment, NoteDTO } from './types.js';

interface NoteDemo {
  notes: Note[];
  /** Attachment id to its contents as a data URL. */
  files: Record<number, string>;
  nextId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

function seed(): NoteDemo {
  const now = Date.now();
  const note = (id: number, title: string, body: string, pinned: boolean, days: number): Note => {
    const at = new Date(now - days * 86_400_000).toISOString();
    return { id, title, body, pinned, created_at: at, updated_at: at, attachments: [] };
  };
  return {
    notes: [
      note(1, 'Passport renewal', 'Bring the old passport and two ID photos.\nAppointments: https://www.passport.gov.ph', true, 1),
      note(2, 'Gift ideas', 'Mama: reading glasses\nPapa: a good thermos', false, 3),
      note(3, 'Wi-Fi installer', 'Comes Thursday afternoon. Ask about the faster plan.', false, 9),
    ],
    files: {},
    nextId: 10,
  };
}

const store = () => demoSection<NoteDemo>('notes', seed);
const find = (id: number) => {
  const note = store().notes.find((n) => n.id === id);
  if (!note) throw new Error('Note not found');
  return note;
};

export const mockNotesApi = {
  getNotes: async (q?: string): Promise<Note[]> => {
    await delay();
    const search = q?.trim().toLowerCase();
    const notes = store().notes.filter((note) => !search
      || [note.title, note.body, ...note.attachments.map((a) => a.name)].some((text) => text.toLowerCase().includes(search)));
    return structuredClone(notes.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at)));
  },
  createNote: async (data: NoteDTO): Promise<Note> => {
    await delay();
    const now = new Date().toISOString();
    const note: Note = {
      id: store().nextId++, title: data.title?.trim() ?? '', body: data.body ?? '', pinned: !!data.pinned,
      created_at: now, updated_at: now, attachments: [],
    };
    store().notes.push(note);
    saveDemoData();
    return structuredClone(note);
  },
  updateNote: async (id: number, data: NoteDTO): Promise<Note> => {
    await delay();
    const note = find(id);
    Object.assign(note, data);
    if (data.title !== undefined || data.body !== undefined) note.updated_at = new Date().toISOString();
    saveDemoData();
    return structuredClone(note);
  },
  deleteNote: async (id: number) => {
    await delay();
    const demo = store();
    for (const file of find(id).attachments) delete demo.files[file.id];
    demo.notes = demo.notes.filter((n) => n.id !== id);
    saveDemoData();
    return { message: 'Note deleted', id };
  },
  addAttachment: async (noteId: number, file: NewFile): Promise<NoteAttachment> => {
    const contents = await dataUrl(file.blob);
    const note = find(noteId);
    if (file.blob.size > MAX_FILE_BYTES) throw new Error('That file is larger than 3 MB');
    if (note.attachments.length >= MAX_FILES_PER_NOTE) throw new Error(`A note holds up to ${MAX_FILES_PER_NOTE} files`);
    const attachment: NoteAttachment = {
      id: store().nextId++, note_id: noteId, name: file.name, mime_type: file.type, size: file.blob.size,
      created_at: new Date().toISOString(),
    };
    note.attachments.push(attachment);
    note.updated_at = attachment.created_at;
    store().files[attachment.id] = contents;
    saveDemoData();
    return { ...attachment };
  },
  getAttachment: async (_noteId: number, id: number): Promise<Blob> => {
    await delay();
    const contents = store().files[id];
    if (!contents) throw new Error('File not found');
    const [head, base64] = contents.split(',');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
  },
  deleteAttachment: async (noteId: number, id: number) => {
    await delay();
    const note = find(noteId);
    note.attachments = note.attachments.filter((a) => a.id !== id);
    delete store().files[id];
    saveDemoData();
    return { message: 'File removed', id };
  },
};
