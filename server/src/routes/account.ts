import { Router } from 'express';
import { changePassword, deleteAccount, exportAccount, logoutEverywhere, setPaydays } from '../controllers/account';
import { accountPasswordRateLimit } from '../middleware/rate-limit';
import { validateBody } from '../middleware/validate';
import { changePasswordSchema, deleteAccountSchema, paydaysSchema } from '../validation/schemas';

// Every route here needs a signed-in session (mounted behind requireAuth).
const router = Router();

router.get('/export', exportAccount);
router.post('/password', accountPasswordRateLimit, validateBody(changePasswordSchema), changePassword);
router.post('/logout-all', logoutEverywhere);
router.put('/paydays', validateBody(paydaysSchema), setPaydays);
router.delete('/', accountPasswordRateLimit, validateBody(deleteAccountSchema), deleteAccount);

export default router;
