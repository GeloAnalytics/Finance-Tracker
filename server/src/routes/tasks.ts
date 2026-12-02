import { Router } from 'express';
import { getTasks, createTask, updateTask, deleteTask } from '../controllers/tasks';
import { validateBody } from '../middleware/validate';
import { createTaskSchema, updateTaskSchema } from '../validation/schemas';

const router = Router();

router.get('/', getTasks);
router.post('/', validateBody(createTaskSchema), createTask);
router.put('/:id', validateBody(updateTaskSchema), updateTask);
router.delete('/:id', deleteTask);

export default router;
