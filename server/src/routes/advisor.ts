import { Router } from 'express';
import { chat, getHistory, clearHistory } from '../controllers/advisor';
import { validateBody } from '../middleware/validate';
import { advisorRateLimit } from '../middleware/rate-limit';
import { advisorChatSchema } from '../validation/schemas';

const router = Router();

router.post('/chat', advisorRateLimit, validateBody(advisorChatSchema), chat);
router.get('/history', getHistory);
router.delete('/history', clearHistory);

export default router;
