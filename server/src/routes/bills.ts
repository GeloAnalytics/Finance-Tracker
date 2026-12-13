import { Router } from 'express';
import { getBills, createBill, updateBill, deleteBill, payOrBuyItem } from '../controllers/bills';
import { validateBody } from '../middleware/validate';
import { createBillSchema, updateBillSchema, payBillSchema } from '../validation/schemas';
import { requireOwnCategory } from '../middleware/category';
import { requireOwnWallet } from '../middleware/wallet';

const router = Router();

router.get('/', getBills);
router.post('/', validateBody(createBillSchema), requireOwnCategory, createBill);
router.put('/:id', validateBody(updateBillSchema), requireOwnCategory, updateBill);
router.delete('/:id', deleteBill);
router.post('/:id/pay-or-buy', validateBody(payBillSchema), requireOwnCategory, requireOwnWallet, payOrBuyItem);

export default router;
