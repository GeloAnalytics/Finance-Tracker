import { Router } from 'express';
import { getReserves, createReserve, updateReserve, deleteReserve, spendReserve } from '../controllers/reserves';
import { validateBody } from '../middleware/validate';
import { requireOwnCategory } from '../middleware/category';
import { requireOwnWallet } from '../middleware/wallet';
import { createReserveSchema, updateReserveSchema, spendReserveSchema } from '../validation/schemas';

const router = Router();

router.get('/', getReserves);
router.post('/', validateBody(createReserveSchema), createReserve);
router.put('/:id', validateBody(updateReserveSchema), updateReserve);
router.delete('/:id', deleteReserve);
router.post('/:id/spend', validateBody(spendReserveSchema), requireOwnCategory, requireOwnWallet, spendReserve);

export default router;
