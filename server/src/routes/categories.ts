import { Router } from 'express';
import { getCategories, createCategory, updateCategory, deleteCategory } from '../controllers/categories';
import { validateBody } from '../middleware/validate';
import { createCategorySchema, updateCategorySchema } from '../validation/schemas';

const router = Router();

router.get('/', getCategories);
router.post('/', validateBody(createCategorySchema), createCategory);
router.put('/:id', validateBody(updateCategorySchema), updateCategory);
router.delete('/:id', deleteCategory);

export default router;
