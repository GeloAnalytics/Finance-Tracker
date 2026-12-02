import { Router } from 'express';
import { getGroceries, getSuggestions, createGrocery, updateGrocery, deleteGrocery, finishShopping } from '../controllers/groceries';
import { validateBody } from '../middleware/validate';
import { createGrocerySchema, updateGrocerySchema, finishShoppingSchema } from '../validation/schemas';

const router = Router();

router.get('/', getGroceries);
router.get('/suggestions', getSuggestions);
router.post('/finish', validateBody(finishShoppingSchema), finishShopping);
router.post('/', validateBody(createGrocerySchema), createGrocery);
router.put('/:id', validateBody(updateGrocerySchema), updateGrocery);
router.delete('/:id', deleteGrocery);

export default router;
