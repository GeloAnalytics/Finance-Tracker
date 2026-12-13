import { request, requestBlob, query } from '../../http.js';
import type { NewFile, Note, NoteAttachment, NoteDTO } from './types.js';

export const notesApi = {
  getNotes: (q?: string) => request<Note[]>(`/notes${query({ q })}`),
  createNote: (data: NoteDTO) => request<Note>('/notes', { method: 'POST', body: JSON.stringify(data) }),
  updateNote: (id: number, data: NoteDTO) => request<Omit<Note, 'attachments'>>(`/notes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteNote: (id: number) => request<{ message: string; id: number }>(`/notes/${id}`, { method: 'DELETE' }),
  addAttachment: (noteId: number, file: NewFile) => request<NoteAttachment>(`/notes/${noteId}/attachments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      // Headers carry plain ASCII only.
      'X-File-Name': encodeURIComponent(file.name),
      'X-File-Type': encodeURIComponent(file.type),
    },
    body: file.blob,
  }),
  getAttachment: (noteId: number, id: number) => requestBlob(`/notes/${noteId}/attachments/${id}`),
  deleteAttachment: (noteId: number, id: number) =>
    request<{ message: string; id: number }>(`/notes/${noteId}/attachments/${id}`, { method: 'DELETE' }),
};
