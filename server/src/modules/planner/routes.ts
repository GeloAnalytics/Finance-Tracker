import { Router } from 'express';
import { getPlan, createItem, updateItem, deleteItem, setExcluded, fillLimits } from './controller';
import { validateBody, validateIdParam } from '../../middleware/validate';
import { createItemSchema, updateItemSchema, excludeSchema, fillSchema } from './schemas';

const router = Router();
router.param('id', validateIdParam);

router.get('/', getPlan);
router.post('/items', validateBody(createItemSchema), createItem);
router.put('/items/:id', validateBody(updateItemSchema), updateItem);
router.delete('/items/:id', deleteItem);
router.put('/excluded', validateBody(excludeSchema), setExcluded);
router.post('/fill', validateBody(fillSchema), fillLimits);

export default router;
