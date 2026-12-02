import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { icon } from '../../icons.js';
import { addDays, formatDate, parseDate, todayString } from '../../utils/date.js';
import { SLOTS } from '../cookbook';
import { weekDates, weekStart } from './utils.js';
import { createViewModal, removeViewModals } from '../../utils/view-modal.js';
import { navigateTo } from '../../router.js';
import type { Dish, MealSlot } from '../cookbook';
import type { MealEntry } from './types.js';

const weekday = (date: string) => parseDate(date).toLocaleDateString('en-US', { weekday: 'short' });
const dayMonth = (date: string) => formatDate(date, { month: 'short', day: 'numeric' });

export const renderMeals = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  removeViewModals();

  container.innerHTML = `
    <div id="meals-root" style="display: contents;">
      <div class="page-header">
        <div>
          <h2 class="page-title">Meal plan</h2>
          <p class="page-subtitle">What you will eat, day by day.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-shopping">${icon('groceries')}Shopping list</button>
      </div>

      <section class="card">
        <div class="week-nav">
          <button type="button" class="icon-btn" id="week-prev" aria-label="Previous week">${icon('previous')}</button>
          <strong id="week-label"></strong>
          <button type="button" class="icon-btn" id="week-next" aria-label="Next week">${icon('next')}</button>
          <button type="button" class="btn btn-ghost btn-sm" id="week-today">This week</button>
        </div>
      </section>

      <div id="week-grid" class="week-grid"><div class="empty-state">Loading…</div></div>
    </div>
  `;

  const root = document.getElementById('meals-root')!;
  const alive = () => root.isConnected;
  const today = todayString();
  let start = weekStart(today);
  let meals: MealEntry[] = [];
  let dishes: Dish[] | null = null;
  // A request for a week the user has already left must not draw over the new one.
  let loadId = 0;

  const ensureDishes = async (): Promise<Dish[]> => {
    if (!dishes) dishes = await api.getDishes();
    return dishes;
  };

  // ── Add-a-meal dialog ──────────────────────────────────────────────────────
  const picker = createViewModal({
    title: 'Plan a meal',
    wide: true,
    bodyHtml: `
      <input type="search" id="pick-search" class="form-input" placeholder="Search your cookbook" aria-label="Search your cookbook" />
      <div id="pick-list" class="pick-list"></div>
      <form id="pick-custom" class="pick-custom" autocomplete="off">
        <input type="text" id="pick-title" class="form-input" placeholder="Or type something else, e.g. Leftovers" aria-label="Meal name" maxlength="150" />
        <button type="submit" class="btn btn-secondary">Add</button>
      </form>
    `,
  });
  let pickDate = today;
  let pickSlot: MealSlot = 'dinner';

  const renderPicks = () => {
    const term = picker.body.querySelector<HTMLInputElement>('#pick-search')!.value.trim().toLowerCase();
    const list = picker.body.querySelector('#pick-list')!;
    const all = dishes ?? [];
    // Dishes meant for this meal come first.
    const sorted = [...all].sort((a, b) =>
      Number(b.meal_types.includes(pickSlot)) - Number(a.meal_types.includes(pickSlot)) || a.name.localeCompare(b.name));
    const shown = sorted.filter((d) => !term || d.name.toLowerCase().includes(term) || d.ingredients.some((i) => i.name.toLowerCase().includes(term)));
    if (all.length === 0) {
      list.innerHTML = `<p class="muted">Your cookbook is empty. <a href="#cookbook">Add a dish</a> or type a meal below.</p>`;
      return;
    }
    list.innerHTML = shown.length === 0
      ? '<p class="muted">No dishes match.</p>'
      : shown.map((d) => `
        <button type="button" class="pick-item" data-dish="${d.id}">
          <span class="pick-name">${escapeHtml(d.name)}</span>
          <span class="row-meta">
            <span>${d.kind === 'order' ? 'Ordered' : 'Cooked'}</span>
            ${d.meal_types.includes(pickSlot) ? '<span class="badge badge-positive">Fits this meal</span>' : ''}
          </span>
        </button>`).join('');
  };

  const openPicker = async (date: string, slot: MealSlot) => {
    pickDate = date;
    pickSlot = slot;
    picker.setTitle(`${SLOTS.find((s) => s.key === slot)?.label} · ${weekday(date)} ${dayMonth(date)}`);
    picker.body.querySelector<HTMLInputElement>('#pick-search')!.value = '';
    picker.body.querySelector<HTMLInputElement>('#pick-title')!.value = '';
    picker.open();
    try {
      await ensureDishes();
    } catch {
      showToast('Failed to load your cookbook', 'error');
    }
    renderPicks();
  };

  const addMeal = async (data: { dish_id?: number; title?: string }) => {
    try {
      await api.createMeal({ date: pickDate, slot: pickSlot, ...data });
      picker.close();
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to plan meal', 'error');
    }
  };

  picker.body.querySelector('#pick-search')!.addEventListener('input', renderPicks);
  picker.body.querySelector('#pick-list')!.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-dish]');
    if (item) void addMeal({ dish_id: Number(item.dataset.dish) });
    else if ((e.target as HTMLElement).closest('a')) picker.close();
  });
  picker.body.querySelector('#pick-custom')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = picker.body.querySelector<HTMLInputElement>('#pick-title')!.value.trim();
    if (title) void addMeal({ title });
  });

  // ── Shopping list dialog ───────────────────────────────────────────────────
  const shopping = createViewModal({
    title: 'Shopping list from your plan',
    form: true,
    bodyHtml: `
      <p class="muted">Adds the ingredients of every dish planned in these days to your grocery list. Items already on the list are topped up, not repeated.</p>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="shop-from">From</label>
          <input type="date" id="shop-from" class="form-input" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="shop-to">To</label>
          <input type="date" id="shop-to" class="form-input" required />
        </div>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">${icon('groceries')}Add to groceries</button>
      </div>
    `,
  });

  root.querySelector('#btn-shopping')!.addEventListener('click', () => {
    // Default to what is still ahead in the week on screen.
    const end = addDays(start, 6);
    shopping.body.querySelector<HTMLInputElement>('#shop-from')!.value = today > start && today <= end ? today : start;
    shopping.body.querySelector<HTMLInputElement>('#shop-to')!.value = end;
    shopping.open();
  });

  shopping.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const from = shopping.body.querySelector<HTMLInputElement>('#shop-from')!.value;
    const to = shopping.body.querySelector<HTMLInputElement>('#shop-to')!.value;
    try {
      const result = await api.mealsToGroceries(from, to);
      shopping.close();
      if (result.added === 0 && result.merged === 0) {
        showToast('No planned dishes in those days have ingredients', 'info');
        return;
      }
      showToast(`Grocery list: ${result.added} added, ${result.merged} topped up`, 'success');
      navigateTo('groceries');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to build the list', 'error');
    }
  });

  // ── Week ───────────────────────────────────────────────────────────────────
  const render = () => {
    if (!alive()) return;
    const days = weekDates(start);
    root.querySelector('#week-label')!.textContent = `${dayMonth(days[0])} – ${formatDate(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}`;
    root.querySelector('#week-grid')!.innerHTML = days.map((date) => `
      <section class="card meal-day ${date === today ? 'today' : ''}" data-date="${date}">
        <h3 class="meal-day-head">${weekday(date)} <span class="muted">${dayMonth(date)}</span>${date === today ? ' <span class="badge badge-positive">Today</span>' : ''}</h3>
        ${SLOTS.map((slot) => {
          const entries = meals.filter((m) => m.date === date && m.slot === slot.key);
          return `
            <div class="meal-slot">
              <div class="meal-slot-head">
                <span class="meal-slot-name">${slot.label}</span>
                <button type="button" class="icon-btn meal-add" data-add="${slot.key}" aria-label="Add ${slot.label.toLowerCase()} on ${weekday(date)} ${dayMonth(date)}">${icon('add', 16)}</button>
              </div>
              ${entries.map((m) => `
                <div class="meal-entry" data-id="${m.id}">
                  <span class="meal-title">${escapeHtml(m.title)}${m.dish_kind === 'order' ? ' <span class="badge badge-muted">Order</span>' : ''}</span>
                  <button type="button" class="icon-btn danger" data-remove aria-label="Remove ${escapeHtml(m.title)}" title="Remove">${icon('close', 14)}</button>
                </div>`).join('')}
            </div>`;
        }).join('')}
      </section>`).join('');
  };

  const load = async () => {
    const mine = ++loadId;
    try {
      const entries = await api.getMeals(start, addDays(start, 6));
      if (!alive() || mine !== loadId) return;
      meals = entries;
      render();
    } catch {
      if (alive() && mine === loadId) showToast('Failed to load your meal plan', 'error');
    }
  };

  const goTo = (newStart: string) => {
    start = newStart;
    meals = [];
    render();
    void load();
  };

  root.querySelector('#week-prev')!.addEventListener('click', () => goTo(addDays(start, -7)));
  root.querySelector('#week-next')!.addEventListener('click', () => goTo(addDays(start, 7)));
  root.querySelector('#week-today')!.addEventListener('click', () => goTo(weekStart(today)));

  root.querySelector('#week-grid')!.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    const add = target.closest<HTMLElement>('[data-add]');
    if (add) {
      const date = add.closest<HTMLElement>('[data-date]')!.dataset.date!;
      await openPicker(date, add.dataset.add as MealSlot);
      return;
    }
    const remove = target.closest<HTMLElement>('[data-remove]');
    if (remove) {
      const id = Number(remove.closest<HTMLElement>('[data-id]')!.dataset.id);
      try {
        await api.deleteMeal(id);
        meals = meals.filter((m) => m.id !== id);
        render();
      } catch {
        showToast('Failed to remove meal', 'error');
      }
    }
  });

  render();
  await load();
};
