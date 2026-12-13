import express, { Router, Request, Response, NextFunction } from 'express';
import { getNotes, createNote, updateNote, deleteNote, addAttachment, getAttachment, deleteAttachment, MAX_FILE_BYTES } from './controller';
import { validateBody, validateIdParam } from '../../middleware/validate';
import { createNoteSchema, updateNoteSchema } from './schemas';

const tooLarge = (res: Response) => res.status(413).json({ error: 'That file is larger than 3 MB' });
const readRaw = express.raw({ type: 'application/octet-stream', limit: MAX_FILE_BYTES });

// A file arrives as the raw request body, so it is not limited to the small
// size the rest of the API accepts as JSON. Vercel reads the body itself and
// hands it over as req.body, after which the stream cannot be read again.
function fileBody(req: Request, res: Response, next: NextFunction) {
  if (!Buffer.isBuffer(req.body)) return readRaw(req, res, next);
  if (req.body.length > MAX_FILE_BYTES) return tooLarge(res);
  next();
}

const router = Router();
router.param('id', validateIdParam);
router.param('attachmentId', validateIdParam);

router.get('/', getNotes);
router.post('/', validateBody(createNoteSchema), createNote);
router.put('/:id', validateBody(updateNoteSchema), updateNote);
router.delete('/:id', deleteNote);

router.post('/:id/attachments', fileBody, addAttachment);
router.get('/:id/attachments/:attachmentId', getAttachment);
router.delete('/:id/attachments/:attachmentId', deleteAttachment);

router.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err?.type !== 'entity.too.large') return next(err);
  tooLarge(res);
});

export default router;
