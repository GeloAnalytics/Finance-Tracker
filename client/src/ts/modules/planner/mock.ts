// Demo-mode side of the Budget page's planning. Follows
// server/src/modules/planner, using the same math.

import { demoSection, getDemoData, saveDemoData } from '../../demo/mock-store.js';
import { todayString } from '../../utils/date.js';
import { buildPlan, monthOf, planMonths, usualLimits, type Exclusion, type PlanBill, type PlanInput } from '../../utils/planner.js';
import type { CreatePlanItemDTO, PlanExclusionDTO, PlanItem, UpdatePlanItemDTO } from './types.js';

export interface PlannerDemo {
  /** Expected income. A demo saved by an earlier version may hold other lines. */
  items: (PlanItem & { month: string; kind: string })[];
  excluded: (Exclusion & { month: string })[];
  nextId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const store = () => demoSection<PlannerDemo>('planner', () => ({ items: [], excluded: [], nextId: 10 }));

export function planInput(date: string): PlanInput {
  const data = getDemoData() as ReturnType<typeof getDemoData> & { bills?: PlanBill[] };
  const salary = new Set(data.categories.filter((c) => c.name.toLowerCase() === 'salary').map((c) => c.id));
  const savings = new Set(data.categories.filter((c) => c.budget_group === 'savings').map((c) => c.id));
  const paydays = data.paydays ?? [];
  const joined = data.joinedPaydays ?? [];
  const paidOn = data.transactions.filter((t) => t.type === 'income' && salary.has(t.category_id!)).map((t) => t.date);
  const month = monthOf(date, paydays, paidOn, joined);
  const months = planMonths(month, joined);
  return {
    month,
    date,
    today: todayString(),
    paydays,
    paidOn,
    joined,
    items: store().items
      .filter((i) => months.includes(i.month) && i.kind === 'income')
      .map(({ id, name, amount, pay_slot, month }) => ({ id, name, amount, pay_slot, month })),
    bills: data.bills ?? [],
    debts: data.debts,
    debtCategory: data.categories
      .filter((c) => c.budget_group === 'debt_payments')
      .sort((a, b) => Number(b.name === 'Debt Payment') - Number(a.name === 'Debt Payment') || a.id - b.id)[0]?.id ?? null,
    excluded: store().excluded.filter((e) => months.includes(e.month)),
    // Money back out of savings is not income.
    transactions: data.transactions.filter((t) => t.type !== 'income' || !savings.has(t.category_id!)).map((t) => ({
      id: t.id, type: t.type, amount: t.amount, category_id: t.category_id, date: t.date,
      debt_id: t.debt_id ?? null, is_salary: salary.has(t.category_id!),
    })),
    limits: data.budgets.map((b) => ({
      category_id: b.category_id,
      amount: b.amount,
      date: `${b.year}-${String(b.month).padStart(2, '0')}-${String(b.start_day ?? 1).padStart(2, '0')}`,
    })),
  };
}

const find = (id: number) => {
  const item = store().items.find((i) => i.id === id);
  if (!item) throw new Error('That line is no longer there');
  return item;
};
const shown = ({ id, name, amount, pay_slot }: PlanItem): PlanItem => ({ id, name, amount, pay_slot });

export const mockPlannerApi = {
  getPlan: async (date?: string) => {
    await delay();
    return structuredClone(buildPlan(planInput(date || todayString())));
  },
  createPlanItem: async (data: CreatePlanItemDTO): Promise<PlanItem> => {
    await delay();
    const demo = store();
    const item = {
      id: demo.nextId++, month: data.month, kind: 'income', name: data.name.trim(),
      amount: data.amount, pay_slot: data.pay_slot ?? null,
    };
    demo.items.push(item);
    saveDemoData();
    return shown(item);
  },
  updatePlanItem: async (id: number, data: UpdatePlanItemDTO): Promise<PlanItem> => {
    await delay();
    const item = Object.assign(find(id), data);
    saveDemoData();
    return shown(item);
  },
  deletePlanItem: async (id: number) => {
    await delay();
    find(id);
    store().items = store().items.filter((i) => i.id !== id);
    saveDemoData();
    return { message: 'Removed', id };
  },
  setPlanExcluded: async ({ month, source, ref_id, excluded }: PlanExclusionDTO) => {
    await delay();
    const demo = store();
    demo.excluded = demo.excluded.filter((e) => !(e.month === month && e.source === source && e.ref_id === ref_id));
    if (excluded) demo.excluded.push({ month, source, ref_id });
    saveDemoData();
    return { excluded };
  },
  fillLimits: async (date: string) => {
    await delay();
    const plan = planInput(date);
    const limits = usualLimits(plan);
    const data = getDemoData();
    for (const limit of limits) {
      // Only categories without a limit in the period are filled in.
      const [year, month, start_day] = limit.date.split('-').map(Number);
      data.budgets.push({ id: data.nextIds.budget++, category_id: limit.category_id, amount: limit.amount, year, month, start_day, rollover: false });
    }
    saveDemoData();
    return { added: limits.length };
  },
};
