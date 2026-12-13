import { Router } from 'express';
import { getSavingsGoals, createSavingsGoal, updateSavingsGoal, deleteSavingsGoal, contributeSavings, withdrawSavings } from '../controllers/savings';
import { validateBody } from '../middleware/validate';
import { requireOwnWallet } from '../middleware/wallet';
import { createSavingsGoalSchema, updateSavingsGoalSchema, contributeSavingsSchema } from '../validation/schemas';

const router = Router();

router.get('/', getSavingsGoals);
router.post('/', validateBody(createSavingsGoalSchema), createSavingsGoal);
router.put('/:id', validateBody(updateSavingsGoalSchema), updateSavingsGoal);
router.delete('/:id', deleteSavingsGoal);
router.post('/:id/contribute', validateBody(contributeSavingsSchema), requireOwnWallet, contributeSavings);
router.post('/:id/withdraw', validateBody(contributeSavingsSchema), requireOwnWallet, withdrawSavings);

export default router;
