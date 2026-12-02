import { Router } from 'express';
import { getTasks, createTask, updateTask, deleteTask } from './controller';
import { validateBody, validateIdParam } from '../../middleware/validate';
import { createTaskSchema, updateTaskSchema } from './schemas';

const router = Router();
router.param('id', validateIdParam);

router.get('/', getTasks);
router.post('/', validateBody(createTaskSchema), createTask);
router.put('/:id', validateBody(updateTaskSchema), updateTask);
router.delete('/:id', deleteTask);

export default router;
