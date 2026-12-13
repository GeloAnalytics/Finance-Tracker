export type { Plan, PlanItem, PlanLine, NewPlanItem } from '../../utils/planner.js';

export interface CreatePlanItemDTO {
  month: string;
  kind: 'income' | 'expense';
  name?: string;
  category_id?: number | null;
  amount: number;
  pay_slot?: number | null;
}

export type UpdatePlanItemDTO = Partial<Omit<CreatePlanItemDTO, 'month' | 'kind'>>;

export interface PlanExclusionDTO {
  month: string;
  source: 'bill' | 'debt';
  ref_id: number;
  excluded: boolean;
}
