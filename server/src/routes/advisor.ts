import { Router, Request, Response, NextFunction } from 'express';
import { chat, getHistory, clearHistory } from '../controllers/advisor';
import { validateBody } from '../middleware/validate';
import { advisorRateLimit } from '../middleware/rate-limit';
import { advisorChatSchema } from '../validation/schemas';
import { canUseAdvisor } from '../services/advisor-access';

// Refused before anything is saved or sent to Google.
function requireAdvisorAccess(req: Request, res: Response, next: NextFunction) {
  if (!canUseAdvisor(req.user?.email)) {
    return res.status(403).json({ error: 'The Advisor is turned off for this account.' });
  }
  next();
}

const router = Router();

router.get('/status', (req, res) => res.json({ enabled: canUseAdvisor(req.user?.email) }));
router.post('/chat', requireAdvisorAccess, advisorRateLimit, validateBody(advisorChatSchema), chat);
router.get('/history', getHistory);
router.delete('/history', clearHistory);

export default router;
