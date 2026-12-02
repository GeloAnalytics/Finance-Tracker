import { Router } from 'express';
import { getGroceries, getSuggestions, createGrocery, updateGrocery, deleteGrocery, finishShopping } from './controller';
import { validateBody, validateIdParam } from '../../middleware/validate';
import { createGrocerySchema, updateGrocerySchema, finishShoppingSchema } from './schemas';

const router = Router();
router.param('id', validateIdParam);

router.get('/', getGroceries);
router.get('/suggestions', getSuggestions);
router.post('/finish', validateBody(finishShoppingSchema), finishShopping);
router.post('/', validateBody(createGrocerySchema), createGrocery);
router.put('/:id', validateBody(updateGrocerySchema), updateGrocery);
router.delete('/:id', deleteGrocery);

export default router;
