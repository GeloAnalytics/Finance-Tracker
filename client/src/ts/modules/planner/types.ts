export type { Plan, PlanItem, PlanLine, PlanPeriodTotals } from '../../utils/planner.js';

export interface CreatePlanItemDTO {
  month: string;
  name: string;
  amount: number;
  pay_slot?: number | null;
}

export type UpdatePlanItemDTO = Partial<Omit<CreatePlanItemDTO, 'month'>>;

export interface PlanExclusionDTO {
  month: string;
  source: 'bill' | 'debt';
  ref_id: number;
  excluded: boolean;
}
