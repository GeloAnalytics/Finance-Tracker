import { Router } from 'express';
import { getDebts, createDebt, updateDebt, deleteDebt, getPayoffPlan, payDebt } from '../controllers/debts';
import { validateBody } from '../middleware/validate';
import { requireOwnCategory } from '../middleware/category';
import { requireOwnWallet } from '../middleware/wallet';
import { createDebtSchema, updateDebtSchema, payDebtSchema } from '../validation/schemas';

const router = Router();

// IMPORTANT: specific routes must be registered BEFORE parameterized ones
router.get('/payoff', getPayoffPlan);
router.get('/', getDebts);
router.post('/', validateBody(createDebtSchema), createDebt);
router.put('/:id', validateBody(updateDebtSchema), updateDebt);
router.delete('/:id', deleteDebt);
router.post('/:id/pay', validateBody(payDebtSchema), requireOwnCategory, requireOwnWallet, payDebt);

export default router;
