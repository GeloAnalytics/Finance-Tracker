import { request, query } from '../../http.js';
import type { CreatePlanItemDTO, Plan, PlanExclusionDTO, PlanItem, UpdatePlanItemDTO } from './types.js';

const post = <T>(url: string, body: unknown) => request<T>(url, { method: 'POST', body: JSON.stringify(body) });

export const plannerApi = {
  getPlan: (month: string) => request<Plan>(`/planner${query({ month })}`),
  createPlanItem: (data: CreatePlanItemDTO) => post<PlanItem>('/planner/items', data),
  updatePlanItem: (id: number, data: UpdatePlanItemDTO) =>
    request<PlanItem>(`/planner/items/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePlanItem: (id: number) => request<{ message: string; id: number }>(`/planner/items/${id}`, { method: 'DELETE' }),
  setPlanExcluded: (data: PlanExclusionDTO) =>
    request<{ excluded: boolean }>('/planner/excluded', { method: 'PUT', body: JSON.stringify(data) }),
  fillPlan: (month: string) => post<{ added: number }>('/planner/fill', { month }),
  copyPlan: (month: string) => post<{ added: number }>('/planner/copy', { month }),
  applyPlanLimits: (month: string) => post<{ saved: number; categories: number }>('/planner/limits', { month }),
};
