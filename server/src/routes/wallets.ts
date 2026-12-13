import { Router } from 'express';
import { getWallets, createWallet, updateWallet, deleteWallet, createTransfer, deleteTransfer } from '../controllers/wallets';
import { validateBody } from '../middleware/validate';
import { requireOwnWallet } from '../middleware/wallet';
import { createWalletSchema, updateWalletSchema, transferSchema } from '../validation/schemas';

const router = Router();

router.post('/transfers', validateBody(transferSchema), requireOwnWallet, createTransfer);
router.delete('/transfers/:id', deleteTransfer);
router.get('/', getWallets);
router.post('/', validateBody(createWalletSchema), createWallet);
router.put('/:id', validateBody(updateWalletSchema), updateWallet);
router.delete('/:id', deleteWallet);

export default router;
