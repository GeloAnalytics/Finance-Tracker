import { Router } from 'express';
import { getDishes, createDish, updateDish, deleteDish, dishToGroceries } from '../controllers/dishes';
import { validateBody } from '../middleware/validate';
import { createDishSchema, updateDishSchema, dishToGroceriesSchema } from '../validation/schemas';

const router = Router();

router.get('/', getDishes);
router.post('/', validateBody(createDishSchema), createDish);
router.put('/:id', validateBody(updateDishSchema), updateDish);
router.delete('/:id', deleteDish);
router.post('/:id/to-groceries', validateBody(dishToGroceriesSchema), dishToGroceries);

export default router;
