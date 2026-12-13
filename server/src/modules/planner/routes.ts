import { Router } from 'express';
import { getPlan, createItem, updateItem, deleteItem, setExcluded, fillPlan, copyPlan, applyLimits } from './controller';
import { validateBody, validateIdParam } from '../../middleware/validate';
import { requireOwnCategory } from '../../middleware/category';
import { createItemSchema, updateItemSchema, excludeSchema, monthSchema } from './schemas';

const router = Router();
router.param('id', validateIdParam);

router.get('/', getPlan);
router.post('/items', validateBody(createItemSchema), requireOwnCategory, createItem);
router.put('/items/:id', validateBody(updateItemSchema), requireOwnCategory, updateItem);
router.delete('/items/:id', deleteItem);
router.put('/excluded', validateBody(excludeSchema), setExcluded);
router.post('/fill', validateBody(monthSchema), fillPlan);
router.post('/copy', validateBody(monthSchema), copyPlan);
router.post('/limits', validateBody(monthSchema), applyLimits);

export default router;
