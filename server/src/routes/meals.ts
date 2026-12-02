import { Router } from 'express';
import { getMeals, createMeal, updateMeal, deleteMeal, mealsToGroceries } from '../controllers/meals';
import { validateBody } from '../middleware/validate';
import { createMealSchema, updateMealSchema, mealRangeSchema } from '../validation/schemas';

const router = Router();

router.get('/', getMeals);
router.post('/shopping-list', validateBody(mealRangeSchema), mealsToGroceries);
router.post('/', validateBody(createMealSchema), createMeal);
router.put('/:id', validateBody(updateMealSchema), updateMeal);
router.delete('/:id', deleteMeal);

export default router;
