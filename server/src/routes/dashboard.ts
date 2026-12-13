import { Router } from 'express';
import { getDashboardSummary } from '../controllers/dashboard';
import { getCategories } from '../controllers/categories';

const router = Router();

router.get('/summary', getDashboardSummary);
router.get('/categories', getCategories);

export default router;
