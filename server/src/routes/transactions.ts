import { Router } from 'express';
import { getTransactions, createTransaction, updateTransaction, deleteTransaction } from '../controllers/transactions';
import { validateBody } from '../middleware/validate';
import { createTransactionSchema, updateTransactionSchema } from '../validation/schemas';
import { requireOwnCategory } from '../middleware/category';
import { requireOwnWallet } from '../middleware/wallet';

const router = Router();

router.get('/', getTransactions);
router.post('/', validateBody(createTransactionSchema), requireOwnCategory, requireOwnWallet, createTransaction);
router.put('/:id', validateBody(updateTransactionSchema), requireOwnCategory, requireOwnWallet, updateTransaction);
router.delete('/:id', deleteTransaction);

export default router;
