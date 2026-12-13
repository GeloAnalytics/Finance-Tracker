// Demo-mode planner. Follows server/src/modules/planner, using the same math.

import { demoSection, getDemoData, saveDemoData } from '../../demo/mock-store.js';
import { periodAt, periodIndex, scheduledPayday } from '../../utils/budget-math.js';
import { todayString } from '../../utils/date.js';
import {
  buildPlan, itemsToCopy, planLimits, shiftMonth, suggestItems,
  type Exclusion, type NewPlanItem, type PlanBill, type PlanInput,
} from '../../utils/planner.js';
import type { CreatePlanItemDTO, PlanExclusionDTO, PlanItem, UpdatePlanItemDTO } from './types.js';

export interface PlannerDemo {
  items: (PlanItem & { month: string })[];
  excluded: (Exclusion & { month: string })[];
  nextId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

function seed(): PlannerDemo {
  const month = shiftMonth(todayString().slice(0, 7), 1);
  const line = (id: number, kind: PlanItem['kind'], name: string, category_id: number | null, amount: number) =>
    ({ id, month, kind, name, category_id, amount, pay_slot: null });
  return {
    items: [
      line(1, 'income', 'Salary', null, 45000),
      line(2, 'expense', '', 7, 6000),
      line(3, 'expense', '', 9, 2500),
      line(4, 'expense', 'Gifts', null, 3000),
    ],
    excluded: [],
    nextId: 10,
  };
}

const store = () => demoSection<PlannerDemo>('planner', seed);
const itemsOf = (month: string): PlanItem[] =>
  store().items.filter((i) => i.month === month).map(({ month: _month, ...item }) => ({ ...item }));

function input(month: string): PlanInput {
  const data = getDemoData() as ReturnType<typeof getDemoData> & { bills?: PlanBill[] };
  const salary = new Set(data.categories.filter((c) => c.name.toLowerCase() === 'salary').map((c) => c.id));
  return {
    month,
    today: todayString(),
    paydays: data.paydays ?? [],
    paidOn: data.transactions.filter((t) => t.type === 'income' && salary.has(t.category_id!)).map((t) => t.date),
    items: itemsOf(month),
    previousItems: itemsOf(shiftMonth(month, -1)).length,
    bills: data.bills ?? [],
    debts: data.debts,
    excluded: store().excluded.filter((e) => e.month === month),
    transactions: data.transactions.map((t) => ({
      id: t.id, type: t.type, amount: t.amount, category_id: t.category_id, date: t.date,
      debt_id: t.debt_id ?? null, is_salary: salary.has(t.category_id!),
    })),
  };
}

function add(month: string, items: NewPlanItem[]): number {
  const demo = store();
  for (const item of items) demo.items.push({ ...item, id: demo.nextId++, month });
  saveDemoData();
  return items.length;
}

const find = (id: number) => {
  const item = store().items.find((i) => i.id === id);
  if (!item) throw new Error('That line is no longer there');
  return item;
};

export const mockPlannerApi = {
  getPlan: async (month: string) => {
    await delay();
    return structuredClone(buildPlan(input(month)));
  },
  createPlanItem: async (data: CreatePlanItemDTO): Promise<PlanItem> => {
    await delay();
    const demo = store();
    const item = {
      id: demo.nextId++, month: data.month, kind: data.kind, name: data.name?.trim() ?? '',
      category_id: data.kind === 'income' ? null : data.category_id ?? null, amount: data.amount, pay_slot: data.pay_slot ?? null,
    };
    demo.items.push(item);
    saveDemoData();
    return { ...item };
  },
  updatePlanItem: async (id: number, data: UpdatePlanItemDTO): Promise<PlanItem> => {
    await delay();
    const item = Object.assign(find(id), data);
    saveDemoData();
    return { ...item };
  },
  deletePlanItem: async (id: number) => {
    await delay();
    find(id);
    store().items = store().items.filter((i) => i.id !== id);
    saveDemoData();
    return { message: 'Removed from the plan', id };
  },
  setPlanExcluded: async ({ month, source, ref_id, excluded }: PlanExclusionDTO) => {
    await delay();
    const demo = store();
    demo.excluded = demo.excluded.filter((e) => !(e.month === month && e.source === source && e.ref_id === ref_id));
    if (excluded) demo.excluded.push({ month, source, ref_id });
    saveDemoData();
    return { excluded };
  },
  fillPlan: async (month: string) => {
    await delay();
    const latest = new Map<number, number>();
    const byDate = [...getDemoData().budgets].sort((a, b) =>
      (a.year - b.year) || (a.month - b.month) || ((a.start_day ?? 1) - (b.start_day ?? 1)));
    for (const budget of byDate) latest.set(budget.category_id, budget.amount);
    const limits = [...latest].map(([category_id, amount]) => ({ category_id, amount }));
    return { added: add(month, suggestItems(input(month), limits)) };
  },
  copyPlan: async (month: string) => {
    await delay();
    return { added: add(month, itemsToCopy(itemsOf(shiftMonth(month, -1)), itemsOf(month))) };
  },
  applyPlanLimits: async (month: string) => {
    await delay();
    const plan = input(month);
    const limits = planLimits(plan);
    const data = getDemoData();
    for (const limit of limits) {
      const period = periodAt(limit.date, plan.paydays, plan.paidOn);
      const existing = data.budgets.find((b) => {
        const date = `${b.year}-${String(b.month).padStart(2, '0')}-${String(b.start_day ?? 1).padStart(2, '0')}`;
        return b.category_id === limit.category_id && date >= period.start && date <= period.end;
      });
      if (existing) existing.amount = limit.amount;
      else {
        const [year, monthNumber, start_day] = scheduledPayday(periodIndex(limit.date, plan.paydays, plan.paidOn), plan.paydays)
          .split('-').map(Number);
        data.budgets.push({ id: data.nextIds.budget++, category_id: limit.category_id, amount: limit.amount, year, month: monthNumber, start_day, rollover: false });
      }
    }
    saveDemoData();
    return { saved: limits.length, categories: new Set(limits.map((l) => l.category_id)).size };
  },
};
