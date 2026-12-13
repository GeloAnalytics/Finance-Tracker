export interface NoteAttachment {
  id: number;
  note_id: number;
  name: string;
  mime_type: string;
  size: number;
  created_at: string;
}

export interface Note {
  id: number;
  title: string;
  body: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  attachments: NoteAttachment[];
}

export interface NoteDTO {
  title?: string;
  body?: string;
  pinned?: boolean;
}

/** A file ready to upload. */
export interface NewFile {
  name: string;
  type: string;
  blob: Blob;
}
