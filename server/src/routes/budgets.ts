import { Router } from 'express';
import { getBudgets, createBudget, deleteBudget, suggestBudgets, getAllocation, updateAllocation, copyBudgets } from '../controllers/budgets';
import { validateBody } from '../middleware/validate';
import { createBudgetSchema, copyBudgetsSchema } from '../validation/schemas';
import { requireOwnCategory } from '../middleware/category';

const router = Router();

// IMPORTANT: specific routes must be registered BEFORE parameterized ones
router.get('/allocation', getAllocation);
router.put('/allocation', updateAllocation);
router.get('/suggest', suggestBudgets);
router.post('/copy', validateBody(copyBudgetsSchema), copyBudgets);
router.get('/', getBudgets);
router.post('/', validateBody(createBudgetSchema), requireOwnCategory, createBudget);
router.delete('/:id', deleteBudget);

export default router;
