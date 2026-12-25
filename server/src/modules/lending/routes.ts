import { Router } from 'express';
import { addUntracked, deleteLoan, getLoans, updateLoan } from './controller';
import { validateBody, validateIdParam } from '../../middleware/validate';
import { untrackedLoanSchema, updateLoanSchema } from './schemas';

const router = Router();
router.param('id', validateIdParam);

// Lending more and being paid back are entries: see POST /api/transactions.
router.get('/', getLoans);
router.post('/', validateBody(untrackedLoanSchema), addUntracked);
router.put('/:id', validateBody(updateLoanSchema), updateLoan);
router.delete('/:id', deleteLoan);

export default router;
