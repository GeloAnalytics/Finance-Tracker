import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';

// Vercel refuses request bodies over 4.5 MB, and files are kept in the database.
export const MAX_FILE_BYTES = 3 * 1024 * 1024;
export const MAX_ACCOUNT_BYTES = 50 * 1024 * 1024;
export const MAX_FILES_PER_NOTE = 12;

// Anyone can create an account, so the per-account limit alone does not stop
// files filling the database. This caps what all accounts hold together.
const DEFAULT_TOTAL_MB = 200;
export function maxTotalBytes(): number {
  const configured = Number(process.env.MAX_TOTAL_FILE_MB);
  return (configured > 0 ? configured : DEFAULT_TOTAL_MB) * 1024 * 1024;
}

// The bytes are left out; they are fetched one file at a time.
const ATTACHMENT_COLUMNS = 'id, note_id, name, mime_type, size, created_at';

const header = (req: Request, name: string) => {
  try {
    return decodeURIComponent(req.get(name) ?? '');
  } catch {
    return '';
  }
};

// GET /api/notes?q= — pinned first, then the most recently changed.
export async function getNotes(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const params: unknown[] = [userId];
    let filter = '';
    if (search) {
      // % and _ are searched for as themselves.
      params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
      filter = `AND (n.title ILIKE $2 OR n.body ILIKE $2
        OR EXISTS (SELECT 1 FROM note_attachments a WHERE a.note_id = n.id AND a.name ILIKE $2))`;
    }
    const notes = await pool.query(
      `SELECT n.* FROM notes n WHERE n.user_id = $1 ${filter} ORDER BY n.pinned DESC, n.updated_at DESC LIMIT 500`,
      params
    );
    const ids = notes.rows.map((note: any) => note.id);
    const files = ids.length === 0
      ? { rows: [] as any[] }
      : await pool.query(
        `SELECT ${ATTACHMENT_COLUMNS} FROM note_attachments WHERE user_id = $1 AND note_id = ANY($2::int[]) ORDER BY id`,
        [userId, ids]
      );
    res.json(notes.rows.map((note: any) => ({
      ...note,
      attachments: files.rows.filter((file: any) => file.note_id === note.id),
    })));
  } catch (err: any) {
    console.error('Error fetching notes:', err.message);
    res.status(500).json({ error: 'Failed to fetch notes' });
  }
}

// POST /api/notes
export async function createNote(req: Request, res: Response) {
  try {
    const { title, body, pinned } = req.body;
    const result = await pool.query(
      'INSERT INTO notes (user_id, title, body, pinned) VALUES ($1, $2, $3, $4) RETURNING *',
      [userIdOf(req), title, body, pinned]
    );
    res.status(201).json({ ...result.rows[0], attachments: [] });
  } catch (err: any) {
    console.error('Error creating note:', err.message);
    res.status(500).json({ error: 'Failed to save the note' });
  }
}

// PUT /api/notes/:id
export async function updateNote(req: Request, res: Response) {
  try {
    const params: unknown[] = [req.params.id, userIdOf(req)];
    const set: string[] = [];
    for (const column of ['title', 'body', 'pinned']) {
      if (req.body[column] === undefined) continue;
      params.push(req.body[column]);
      set.push(`${column} = $${params.length}`);
    }
    // Pinning a note is not editing it, so it keeps its date.
    if (req.body.title !== undefined || req.body.body !== undefined) set.push('updated_at = NOW()');

    const result = await pool.query(
      `UPDATE notes SET ${set.join(', ')} WHERE id = $1 AND user_id = $2 RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Note not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error updating note:', err.message);
    res.status(500).json({ error: 'Failed to save the note' });
  }
}

// DELETE /api/notes/:id — its files go with it.
export async function deleteNote(req: Request, res: Response) {
  try {
    const result = await pool.query('DELETE FROM notes WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, userIdOf(req)]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Note not found' });
    res.json({ message: 'Note deleted', id: Number(req.params.id) });
  } catch (err: any) {
    console.error('Error deleting note:', err.message);
    res.status(500).json({ error: 'Failed to delete the note' });
  }
}

// POST /api/notes/:id/attachments — the file is the body; its name and type
// come in the X-File-Name and X-File-Type headers, URL-encoded.
export async function addAttachment(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const data = req.body;
    if (!Buffer.isBuffer(data) || data.length === 0) return res.status(400).json({ error: 'The file is empty' });
    const name = header(req, 'x-file-name').replace(/[\p{Cc}\\/]/gu, '').trim().slice(0, 200) || 'file';
    const declared = header(req, 'x-file-type').toLowerCase();
    const type = declared.length <= 100 && /^[\w.+-]+\/[\w.+-]+$/.test(declared) ? declared : 'application/octet-stream';

    const usage = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM notes WHERE id = $1 AND user_id = $2) AS owned,
              (SELECT COUNT(*) FROM note_attachments WHERE note_id = $1 AND user_id = $2) AS files,
              (SELECT COALESCE(SUM(size), 0) FROM note_attachments WHERE user_id = $2) AS bytes,
              (SELECT COALESCE(SUM(size), 0) FROM note_attachments) AS total`,
      [req.params.id, userId]
    );
    const { owned, files, bytes, total } = usage.rows[0];
    if (!owned) return res.status(404).json({ error: 'Note not found' });
    if (Number(files) >= MAX_FILES_PER_NOTE) {
      return res.status(400).json({ error: `A note holds up to ${MAX_FILES_PER_NOTE} files` });
    }
    if (Number(bytes) + data.length > MAX_ACCOUNT_BYTES) {
      return res.status(400).json({ error: 'Your notes have reached 50 MB of files. Remove some to add more.' });
    }
    if (Number(total) + data.length > maxTotalBytes()) {
      console.warn('File storage limit reached; uploads are being refused. Raise MAX_TOTAL_FILE_MB or free up space.');
      return res.status(400).json({ error: 'File storage for this site is full, so this file was not saved. Your note text still saves.' });
    }

    // Adding a file is editing the note.
    const result = await pool.query(
      `WITH touched AS (UPDATE notes SET updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id)
       INSERT INTO note_attachments (note_id, user_id, name, mime_type, size, data)
       SELECT id, $2, $3, $4, $5, $6 FROM touched
       RETURNING ${ATTACHMENT_COLUMNS}`,
      [req.params.id, userId, name, type, data.length, data]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Note not found' });
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error saving attachment:', err.message);
    res.status(500).json({ error: 'Failed to save the file' });
  }
}

// GET /api/notes/:id/attachments/:attachmentId — the file itself.
export async function getAttachment(req: Request, res: Response) {
  try {
    const result = await pool.query(
      'SELECT name, data FROM note_attachments WHERE id = $1 AND note_id = $2 AND user_id = $3',
      [req.params.attachmentId, req.params.id, userIdOf(req)]
    );
    const file = result.rows[0];
    if (!file) return res.status(404).json({ error: 'File not found' });
    // Never served as its own type, so a browser cannot be made to run it.
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.send(file.data);
  } catch (err: any) {
    console.error('Error reading attachment:', err.message);
    res.status(500).json({ error: 'Failed to open the file' });
  }
}

// DELETE /api/notes/:id/attachments/:attachmentId
export async function deleteAttachment(req: Request, res: Response) {
  try {
    const result = await pool.query(
      'DELETE FROM note_attachments WHERE id = $1 AND note_id = $2 AND user_id = $3 RETURNING id',
      [req.params.attachmentId, req.params.id, userIdOf(req)]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'File not found' });
    res.json({ message: 'File removed', id: Number(req.params.attachmentId) });
  } catch (err: any) {
    console.error('Error deleting attachment:', err.message);
    res.status(500).json({ error: 'Failed to remove the file' });
  }
}
