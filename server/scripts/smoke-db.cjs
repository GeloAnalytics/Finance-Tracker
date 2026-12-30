// End-to-end check of the built API against a real PostgreSQL database.
// It writes data, so it only runs against a throwaway database whose name ends
// in "_smoke":  DB_NAME=financewise_smoke npm run build && npm run test:db
const assert = require('node:assert/strict');

require('dotenv').config();

if (process.env.DATABASE_URL || !/_smoke$/.test(process.env.DB_NAME || '')) {
  console.error('Refusing to run: set DB_NAME to a throwaway database ending in "_smoke" (and no DATABASE_URL).');
  process.exit(1);
}
process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'smoke-test-secret-0123456789abcdef0123456789';
process.env.GEMINI_API_KEY = 'your_gemini_api_key_here'; // never call Gemini
delete process.env.ADMIN_EMAIL;
delete process.env.ADVISOR_EMAILS;
delete process.env.ADMIN_PASSWORD_HASH;
delete process.env.VERCEL;

const request = require('supertest');
const { app } = require('../dist/app');
const pool = require('../dist/db/connection').default;
const { initializeDatabase } = require('../dist/db/init');
const { getFinancialContext } = require('../dist/services/advisor-engine');
const { addToGroceryList } = require('../dist/modules/groceries');

const today = new Date().toISOString().slice(0, 10);
const dayAfter = n => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);

// Groceries, tasks, cookbook and meal plan, end to end. Returns the ids another
// account must not be able to reach.
async function homeModules({ call, userId, category, expenses }) {
  const onList = async name => (await call('get', '/groceries')).data.find(i => i.name === name);

  // ── Groceries ────────────────────────────────────────────────────
  const milk = await call('post', '/groceries', { name: 'Fresh milk', quantity: 2, unit: 'L', price: 190 }, 201);
  assert.equal(milk.aisle, 'dairy', 'aisle is guessed from the name');
  assert.equal(milk.quantity, 2, 'NUMERIC comes back as a number');
  const rice = await call('post', '/groceries', { name: 'Rice', quantity: 5, unit: 'kg', price: 330, aisle: 'other' }, 201);
  assert.equal(rice.aisle, 'other', 'a chosen aisle wins over the guess');
  await call('post', '/groceries', { name: 'Saffron', quantity: 0.001 }, 400);
  await call('post', '/groceries', { name: 'Eggs', aisle: 'moon' }, 400);
  await call('put', '/groceries/abc', { price: 1 }, 400);
  await call('put', '/groceries/99999999999', { price: 1 }, 400);
  await call('delete', '/groceries/0', undefined, 400);

  await call('put', `/groceries/${milk.id}`, { is_checked: true });
  let list = await call('get', '/groceries');
  assert.deepEqual(list.data.map(i => i.name), ['Rice', 'Fresh milk'], 'unchecked items come first');
  assert.deepEqual([list.estimated_total, list.checked_total, list.remaining_count], [520, 190, 1]);

  const cleared = await call('put', `/groceries/${rice.id}`, { unit: '', note: 'big sack' });
  assert.deepEqual([cleared.unit, cleared.note], [null, 'big sack'], 'an empty unit is stored as none');

  const expensesBefore = await expenses();
  const trip = await call('post', '/groceries/finish', { log_expense: true, amount: 200 });
  assert.equal(trip.archived, 1);
  assert.equal(trip.transaction.amount, 200);
  assert.equal(trip.transaction.category_id, category('Groceries').id);
  assert.equal(trip.transaction.date, today);
  assert.equal(await expenses(), expensesBefore + 1);
  await call('post', '/groceries/finish', {}, 400);
  await call('put', `/groceries/${milk.id}`, { price: 1 }, 404);
  await call('delete', `/groceries/${milk.id}`, undefined, 404);

  // Finishing without the expense records nothing
  await call('post', '/groceries/finish', { log_expense: true, amount: -5 }, 400);
  await call('put', `/groceries/${rice.id}`, { is_checked: true });
  const skipped = await call('post', '/groceries/finish', { log_expense: false });
  assert.equal(skipped.transaction, null);
  assert.equal(await expenses(), expensesBefore + 1);

  assert.deepEqual((await call('get', '/groceries/suggestions')).map(s => s.name), ['Rice', 'Fresh milk'],
    'suggestions are newest first');
  await call('post', '/groceries', { name: 'fresh MILK' }, 201);
  assert.deepEqual((await call('get', '/groceries/suggestions')).map(s => s.name), ['Rice'],
    'an item already on the list is not suggested, whatever its case');

  // History older than 180 days is dropped when a trip finishes
  await pool.query(
    "INSERT INTO grocery_items (user_id, name, archived_at) VALUES ($1, 'Ancient item', NOW() - INTERVAL '400 days')", [userId]);
  assert.ok((await call('get', '/groceries/suggestions')).some(s => s.name === 'Ancient item'));
  const fresh = await onList('fresh MILK');
  await call('put', `/groceries/${fresh.id}`, { is_checked: true });
  await call('post', '/groceries/finish', {});
  assert.ok(!(await call('get', '/groceries/suggestions')).some(s => s.name === 'Ancient item'));

  // ── Tasks ────────────────────────────────────────────────────────
  const big = await call('post', '/tasks', { title: 'Move house', priority: 'high', due_date: today }, 201);
  const step1 = await call('post', '/tasks', { title: 'Book movers', parent_id: big.id }, 201);
  await call('post', '/tasks', { title: 'Pack', parent_id: big.id }, 201);
  await call('post', '/tasks', { title: 'Nested', parent_id: step1.id }, 400);
  const urgent = await call('post', '/tasks', { title: 'Call dentist', priority: 'urgent', notes: 'ask about Friday' }, 201);
  await call('post', '/tasks', { title: 'Garage', priority: 'low' }, 201);
  await call('post', '/tasks', { title: 'Later', priority: 'high', due_date: dayAfter(5) }, 201);
  await call('post', '/tasks', { title: 'Bad', priority: 'asap' }, 400);

  const open = await call('get', '/tasks');
  assert.deepEqual(open.map(t => t.title), ['Call dentist', 'Move house', 'Later', 'Garage'],
    'priority first, then the earliest due date');
  assert.deepEqual(open[1].subtasks.map(s => s.title), ['Book movers', 'Pack']);
  assert.equal(open[1].due_date, today);

  await call('put', `/tasks/${step1.id}`, { status: 'doing' });
  const finished = await call('put', `/tasks/${big.id}`, { status: 'done' });
  assert.equal(finished.status, 'done');
  assert.ok(finished.completed_at);
  const doneTask = (await call('get', '/tasks?scope=done')).find(t => t.id === big.id);
  assert.ok(doneTask.subtasks.length === 2 && doneTask.subtasks.every(s => s.status === 'done' && s.completed_at),
    'finishing a task finishes its steps');
  const reopened = await call('put', `/tasks/${big.id}`, { status: 'todo' });
  assert.equal(reopened.completed_at, null);
  const taskById = async id => (await call('get', '/tasks')).find(t => t.id === id);

  await call('put', `/tasks/${big.id}`, { status: 'done' });
  await call('put', `/tasks/${step1.id}`, { status: 'todo' });
  const afterStepReopened = await taskById(big.id);
  assert.ok(afterStepReopened, 'reopening a step reopens its task');
  assert.equal(afterStepReopened.completed_at, null);

  await call('put', `/tasks/${big.id}`, { status: 'done' });
  await call('post', '/tasks', { title: 'Clean old flat', parent_id: big.id }, 201);
  const withNewStep = await taskById(big.id);
  assert.ok(withNewStep, 'adding a step reopens a finished task');
  assert.deepEqual(withNewStep.subtasks.map(s => s.status), ['done', 'done', 'todo']);

  const blanked = await call('put', `/tasks/${urgent.id}`, { notes: '', due_date: null });
  assert.deepEqual([blanked.notes, blanked.due_date], [null, null]);
  await call('put', `/tasks/${urgent.id}`, {}, 400);

  await call('delete', `/tasks/${big.id}`);
  const orphans = await pool.query('SELECT COUNT(*)::int AS n FROM tasks WHERE parent_id = $1', [big.id]);
  assert.equal(orphans.rows[0].n, 0, 'deleting a task deletes its steps');

  // ── Cookbook ─────────────────────────────────────────────────────
  const tricky = 'Sauce, "special" {braces} \\ back\'slash';
  const adobo = await call('post', '/dishes', {
    name: 'Chicken adobo', meal_types: ['lunch', 'dinner', 'lunch'], servings: 4, prep_minutes: 45,
    ingredients: [
      { name: 'Chicken thighs', quantity: 1, unit: 'kg' },
      { name: tricky, quantity: 0.5, unit: 'cup' },
      { name: 'Salt' },
    ],
  }, 201);
  assert.deepEqual(adobo.meal_types, ['lunch', 'dinner'], 'repeated meal types are dropped');
  assert.deepEqual(adobo.ingredients.map(i => [i.name, i.quantity, i.unit]),
    [['Chicken thighs', 1, 'kg'], [tricky, 0.5, 'cup'], ['Salt', null, null]],
    'ingredients round-trip in order, including awkward characters');
  const takeout = await call('post', '/dishes', { name: 'Takeout', kind: 'order' }, 201);
  assert.deepEqual([takeout.ingredients, takeout.meal_types, takeout.servings], [[], [], 1]);
  await call('post', '/dishes', { name: 'X', meal_types: ['brunch'] }, 400);
  await call('post', '/dishes', { name: 'X', ingredients: [{ name: 'Y', quantity: 0.001 }] }, 400);

  const favorite = await call('put', `/dishes/${adobo.id}`, { is_favorite: true });
  assert.equal(favorite.ingredients.length, 3, 'changing other fields keeps the ingredients');
  const edited = await call('put', `/dishes/${adobo.id}`, {
    ingredients: [{ name: 'Garlic', quantity: 1, unit: 'head' }, { name: 'Chicken thighs', quantity: 1, unit: 'kg' }],
  });
  assert.deepEqual(edited.ingredients.map(i => i.name), ['Garlic', 'Chicken thighs'], 'a sent list replaces the old one');
  assert.equal((await call('get', '/dishes'))[0].id, adobo.id, 'favorites come first');

  assert.deepEqual(await call('post', `/dishes/${adobo.id}/to-groceries`, { servings: 8 }), { added: 2, merged: 0 });
  assert.equal((await onList('Chicken thighs')).quantity, 2, '1 kg for 4 servings is 2 kg for 8');
  assert.equal((await onList('Chicken thighs')).aisle, 'meat');
  assert.deepEqual(await call('post', `/dishes/${adobo.id}/to-groceries`, {}), { added: 0, merged: 2 });
  assert.equal((await onList('Chicken thighs')).quantity, 3, 'an open item is topped up, not repeated');
  assert.deepEqual(await call('post', `/dishes/${takeout.id}/to-groceries`, {}), { added: 0, merged: 0 });

  const pinch = await call('post', '/dishes', {
    name: 'Big batch', servings: 100, ingredients: [{ name: 'Pepper', quantity: 0.25, unit: 'tsp' }],
  }, 201);
  await call('post', `/dishes/${pinch.id}/to-groceries`, { servings: 1 });
  assert.equal((await onList('Pepper')).quantity, 0.01, 'a scaled amount that rounds to zero keeps the smallest amount');

  // ── Meal plan ────────────────────────────────────────────────────
  const later = dayAfter(3);
  const dinner = await call('post', '/meals', { date: today, slot: 'dinner', dish_id: adobo.id }, 201);
  assert.deepEqual([dinner.title, dinner.dish_kind, dinner.date], ['Chicken adobo', 'cook', today]);
  await call('post', '/meals', { date: later, slot: 'dinner', dish_id: adobo.id }, 201);
  const lunch = await call('post', '/meals', { date: today, slot: 'lunch', title: 'Leftovers' }, 201);
  assert.equal(lunch.dish_id, null);
  await call('post', '/meals', { date: today, slot: 'breakfast' }, 400);
  await call('post', '/meals', { date: today, slot: 'brunch', title: 'x' }, 400);
  await call('post', '/meals', { date: today, slot: 'breakfast', dish_id: 99999999 }, 404);

  const plan = await call('get', `/meals?from=${today}&to=${later}`);
  assert.deepEqual(plan.map(m => `${m.date} ${m.slot}`), [`${today} lunch`, `${today} dinner`, `${later} dinner`]);
  await call('get', `/meals?from=${later}&to=${today}`, undefined, 400);
  await call('get', `/meals?from=${today}&to=${dayAfter(63)}`, undefined, 400);
  await call('get', '/meals', undefined, 400);

  const moved = await call('put', `/meals/${lunch.id}`, { slot: 'breakfast', date: dayAfter(1) });
  assert.deepEqual([moved.slot, moved.date, moved.title], ['breakfast', dayAfter(1), 'Leftovers']);
  const swapped = await call('put', `/meals/${lunch.id}`, { dish_id: takeout.id });
  assert.deepEqual([swapped.title, swapped.dish_kind], ['Takeout', 'order']);
  const backToText = await call('put', `/meals/${lunch.id}`, { title: 'Sandwiches' });
  assert.deepEqual([backToText.title, backToText.dish_id], ['Sandwiches', null]);
  await call('put', `/meals/${lunch.id}`, { dish_id: null }, 400);
  await call('put', `/meals/${lunch.id}`, { dish_id: 99999999 }, 404);

  await call('put', `/dishes/${adobo.id}`, { name: 'Adobo' });
  assert.equal((await call('get', `/meals?from=${today}&to=${today}`)).find(m => m.id === dinner.id).title, 'Adobo',
    'a renamed dish shows its new name in the plan');

  // Adobo is planned twice in the range, so its ingredients count twice
  assert.deepEqual(await call('post', '/meals/shopping-list', { from: today, to: later }), { added: 0, merged: 2 });
  assert.equal((await onList('Chicken thighs')).quantity, 5);
  assert.equal((await onList('Garlic')).quantity, 5);

  // Two adds that overlap must not both insert the same new item. Forced
  // deterministically: the first transaction stays open while the second starts.
  const first = await pool.connect();
  const second = await pool.connect();
  try {
    await first.query('BEGIN');
    await second.query('BEGIN');
    await addToGroceryList(first, userId, [{ name: 'Nutmeg', quantity: 1, unit: 'pcs' }]);
    let secondDone = false;
    const secondAdd = addToGroceryList(second, userId, [{ name: 'Nutmeg', quantity: 2, unit: 'pcs' }])
      .then(result => { secondDone = true; return result; });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(secondDone, false, 'the second add waits for the first to finish');
    await first.query('COMMIT');
    assert.deepEqual(await secondAdd, { added: 0, merged: 1 });
    await second.query('COMMIT');
  } finally {
    first.release();
    second.release();
  }
  const nutmeg = (await call('get', '/groceries')).data.filter(i => i.name === 'Nutmeg');
  assert.equal(nutmeg.length, 1, 'overlapping adds merge into one line');
  assert.equal(nutmeg[0].quantity, 3);
  assert.deepEqual(await call('post', '/meals/shopping-list', { from: dayAfter(30), to: dayAfter(31) }), { added: 0, merged: 0 });

  await call('delete', `/dishes/${adobo.id}`);
  const kept = (await call('get', `/meals?from=${today}&to=${today}`)).find(m => m.id === dinner.id);
  assert.ok(kept, 'deleting a dish keeps the meals planned with it');
  assert.deepEqual([kept.dish_id, kept.dish_kind], [null, null]);
  assert.ok(kept.title.length > 0);
  await call('delete', `/meals/${dinner.id}`);
  await call('delete', `/meals/${dinner.id}`, undefined, 404);

  return {
    groceryId: (await onList('Pepper')).id,
    taskId: urgent.id,
    dishId: takeout.id,
    mealId: lunch.id,
  };
}

// The counters live in the database, so separate stores (as separate server
// instances would have) share one count, and an ended window starts again.
async function rateLimits() {
  const { createPostgresStore } = require('../dist/middleware/rate-limit');
  const unreachable = { hit: async () => { throw new Error('fell back to memory'); } };
  const a = createPostgresStore(unreachable);
  const b = createPostgresStore(unreachable);
  assert.equal((await a.hit('smoke:shared', 60000)).count, 1);
  assert.equal((await b.hit('smoke:shared', 60000)).count, 2, 'instances share one counter');
  const hits = await Promise.all(Array.from({ length: 10 }, () => a.hit('smoke:shared', 60000)));
  assert.deepEqual(hits.map(h => h.count).sort((x, y) => x - y), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'concurrent hits each count once');
  const { resetAt } = await a.hit('smoke:short', 1);
  assert.ok(Math.abs(resetAt - Date.now()) < 60000, 'reset time is in epoch milliseconds');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal((await a.hit('smoke:short', 1)).count, 1, 'an ended window starts again');
  await pool.query("DELETE FROM rate_limits WHERE key LIKE 'smoke:%'");
}

// Editing categories, and payments staying in step with bills, debts and goals.
// Uses its own account, with records made before that account had categories of
// its own, as every account created before this feature does.
async function categoriesAndSync() {
  const who = `sync_${Date.now()}`;
  const signup = await request(app).post('/api/auth/register')
    .send({ username: who, email: `${who}@example.com`, password: 'SmokeTest123!' });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const userId = signup.body.user.id;
  const headers = { Authorization: `Bearer ${signup.body.token}`, 'X-Client-Date': today };
  const call = async (method, path, body, status = 200) => {
    const res = await request(app)[method](`/api${path}`).set(headers).send(body);
    assert.equal(res.status, status, `${method.toUpperCase()} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };

  // ── Categories ───────────────────────────────────────────────────
  const shared = (await pool.query("SELECT id FROM categories WHERE user_id IS NULL AND name = 'Utilities'")).rows[0].id;
  await pool.query("INSERT INTO transactions (user_id, type, amount, category_id, date) VALUES ($1, 'expense', 10, $2, $3)",
    [userId, shared, today]);
  await pool.query('INSERT INTO budgets (user_id, category_id, amount, month, year) VALUES ($1, $2, 100, 1, 2030)', [userId, shared]);

  const list = async () => call('get', '/categories');
  const named = async name => (await list()).find(c => c.name === name);
  const utilities = await named('Utilities');
  assert.notEqual(utilities.id, shared, 'the account gets its own copy');
  assert.equal(utilities.use_count, 1, 'earlier records move to the copy');
  assert.equal((await call('get', '/budgets?date=2030-01-01')).data[0].category_id, utilities.id);
  assert.equal((await list()).length, new Set((await list()).map(c => c.name)).size, 'copied once');
  await call('post', '/transactions', { type: 'expense', amount: 1, category_id: shared }, 400);

  const pets = await call('post', '/categories', { name: 'Pets', icon: '🐶', budget_group: 'wants' }, 201);
  await call('post', '/categories', { name: 'pets', budget_group: 'wants' }, 409);
  await call('post', '/categories', { name: 'X', budget_group: 'nope' }, 400);
  const renamed = await call('put', `/categories/${pets.id}`, { name: 'Pet care', budget_group: 'needs' });
  assert.deepEqual([renamed.name, renamed.icon, renamed.budget_group], ['Pet care', '🐶', 'needs']);
  await call('put', `/categories/${shared}`, { name: 'Mine now' }, 404);
  await call('delete', `/categories/${shared}`, undefined, 404);

  const vet = await call('post', '/transactions', { type: 'expense', amount: 300, category_id: pets.id }, 201);
  await call('delete', `/categories/${pets.id}?move_to=${shared}`, undefined, 400);
  await call('delete', `/categories/${pets.id}?move_to=${utilities.id}`);
  const entry = async id => (await call('get', '/transactions?limit=200')).data.find(t => t.id === id);
  assert.equal((await entry(vet.id)).category_id, utilities.id, 'records move to the chosen category');
  await call('delete', `/categories/${utilities.id}`);
  assert.equal((await entry(vet.id)).category_id, null, 'otherwise they become uncategorized');

  // ── Bills ────────────────────────────────────────────────────────
  const bill = await call('post', '/bills', { item_type: 'bill', name: 'Water', amount: 400 }, 201);
  const billState = async () => (await call('get', '/bills')).data.find(b => b.id === bill.id);
  const paid = (await call('post', `/bills/${bill.id}/pay-or-buy`, {})).transaction;
  assert.equal((await entry(paid.id)).from_bill, true);
  await call('put', `/bills/${bill.id}`, { amount: 450 });
  assert.equal((await entry(paid.id)).amount, 450, 'correcting the bill corrects its expense');
  await call('put', `/transactions/${paid.id}`, { amount: 475 });
  assert.equal((await billState()).amount, 475, 'and the other way round');
  await call('delete', `/transactions/${paid.id}`);
  assert.deepEqual([(await billState()).status, (await billState()).paid_transaction_id], ['pending', null],
    'deleting the expense reopens the bill');

  // ── Debts ────────────────────────────────────────────────────────
  const debt = await call('post', '/debts', { name: 'Card', total_amount: 1000, current_balance: 1000 }, 201);
  const debtState = async () => (await call('get', '/debts')).data.find(d => d.id === debt.id);
  await call('post', `/debts/${debt.id}/pay`, { amount: 1000.01 }, 400);
  const part = (await call('post', `/debts/${debt.id}/pay`, { amount: 400 }, 201)).transaction;
  assert.equal((await debtState()).current_balance, 600);
  assert.equal((await entry(part.id)).category_name, 'Debt Payment');
  await call('put', `/transactions/${part.id}`, { amount: 250 });
  assert.equal((await debtState()).current_balance, 750);
  const rest = (await call('post', `/debts/${debt.id}/pay`, { amount: 750 }, 201)).transaction;
  assert.deepEqual([(await debtState()).current_balance, (await debtState()).is_active], [0, false]);
  await call('delete', `/transactions/${rest.id}`);
  assert.deepEqual([(await debtState()).current_balance, (await debtState()).is_active], [750, true]);
  await call('put', `/transactions/${part.id}`, { type: 'income' });
  assert.equal((await debtState()).current_balance, 1000, 'an entry turned into income pays nothing');

  // Borrowed money: in the balance and a debt, never income.
  const overview = () => call('get', '/dashboard/summary');
  const cash = await call('post', '/transactions', { type: 'income', amount: 500, description: 'Cash' }, 201);
  const beforeLoan = await overview();
  const loan = await call('post', '/transactions',
    { type: 'borrowed', amount: 2500, category_id: rest.category_id, description: 'Loan app', new_debt: true }, 201);
  assert.equal(loan.category_id, null, 'borrowed money has no category');
  const withLoan = await overview();
  assert.equal(withLoan.total_balance, beforeLoan.total_balance + 2500);
  assert.equal((await call('get', '/wallets')).total, withLoan.total_balance, 'wallets agree');
  assert.deepEqual([withLoan.monthly_income, withLoan.monthly_expenses, withLoan.budget_income, withLoan.monthly_borrowed],
    [beforeLoan.monthly_income, beforeLoan.monthly_expenses, beforeLoan.budget_income, 2500]);
  assert.equal(withLoan.active_debts_total, beforeLoan.active_debts_total + 2500);
  assert.equal(withLoan.overall.net_worth, beforeLoan.overall.net_worth, 'borrowing makes nobody richer');
  const loanState = async () => {
    const found = (await call('get', '/debts')).data.find(d => d.id === loan.debt_id);
    return found && [found.name, Number(found.total_amount), Number(found.current_balance), found.is_active];
  };
  assert.deepEqual(await loanState(), ['Loan app', 2500, 2500, true]);
  const more = await call('post', '/transactions', { type: 'borrowed', amount: 500, description: 'More', debt_id: loan.debt_id }, 201);
  await call('post', `/debts/${loan.debt_id}/pay`, { amount: 1000 }, 201);
  await call('put', `/transactions/${more.id}`, { amount: 700 });
  assert.deepEqual(await loanState(), ['Loan app', 3200, 2200, true]);
  const kept = await call('put', `/transactions/${more.id}`, { category_id: rest.category_id });
  assert.equal(kept.category_id, null, 'and is not given one by an edit');
  await call('delete', `/transactions/${more.id}`);
  assert.deepEqual(await loanState(), ['Loan app', 2500, 1500, true]);
  await call('post', `/debts/${loan.debt_id}/pay`, { amount: 1500 }, 201);
  await call('put', `/transactions/${loan.id}`, { amount: 2000 });
  assert.deepEqual(await loanState(), ['Loan app', 2000, 0, false], 'a repaid debt keeps its history');
  await call('put', `/transactions/${loan.id}`, { type: 'income' });
  assert.equal(await loanState(), undefined, 'with nothing borrowed there is no debt');
  assert.equal((await overview()).monthly_borrowed, 0);
  assert.equal((await call('get', '/transactions?type=borrowed')).total, 0);
  for (const wrong of [{ type: 'expense', debt_id: debt.id }, { type: 'income', new_debt: true },
    { type: 'borrowed', new_debt: true, debt_id: debt.id }]) {
    await call('post', '/transactions', { amount: 5, ...wrong }, 400);
  }
  await call('post', '/transactions', { type: 'borrowed', amount: 5, debt_id: 99999999 }, 404);
  await call('delete', `/transactions/${cash.id}`);

  // ── Money lent to others ─────────────────────────────────────────
  // Net worth never counts a balance below zero, so there has to be money to lend.
  const funds = await call('post', '/transactions', { type: 'income', amount: 5000, category_id: rest.category_id, description: 'x' }, 201);
  const beforeLending = await overview();
  const lent = await call('post', '/transactions',
    { type: 'lent', amount: 1000, category_id: rest.category_id, new_loan: { name: 'Ana', due_date: dayAfter(-2) } }, 201);
  assert.deepEqual([lent.category_id, lent.description], [null, 'Lent to Ana']);
  const person = async () => (await call('get', '/lending')).data.find(l => l.id === lent.loan_id);
  const afterLending = await overview();
  assert.equal(afterLending.total_balance, beforeLending.total_balance - 1000);
  assert.equal((await call('get', '/wallets')).total, afterLending.total_balance, 'wallets agree');
  assert.deepEqual([afterLending.monthly_income, afterLending.monthly_expenses, afterLending.monthly_lent],
    [beforeLending.monthly_income, beforeLending.monthly_expenses, 1000]);
  assert.deepEqual(afterLending.owed_to_you,
    { total: 1000, people: 1, late: [{ name: 'Ana', amount: 1000, due_date: dayAfter(-2) }] });
  assert.equal(afterLending.overall.net_worth, beforeLending.overall.net_worth, 'lending makes nobody poorer');
  const told = await getFinancialContext(userId, today);
  assert.match(told, /not paid back yet: ₱1,000, ₱1,000 of it past the agreed date/);
  assert.doesNotMatch(told, /Ana/, 'who owes it is not sent');

  const back = await call('post', '/transactions', { type: 'repaid', amount: 400, loan_id: lent.loan_id }, 201);
  assert.equal(back.description, 'Ana paid me back');
  assert.deepEqual([(await person()).owed, (await overview()).monthly_repaid, (await overview()).monthly_income],
    [600, 400, beforeLending.monthly_income]);
  await call('post', '/transactions', { type: 'repaid', amount: 600.01, loan_id: lent.loan_id }, 400);
  await call('put', `/transactions/${back.id}`, { amount: 1000.01 }, 400);
  assert.equal((await person()).repaid, 400, 'a refused change saves nothing');
  await call('put', `/transactions/${back.id}`, { amount: 1000, category_id: rest.category_id });
  assert.equal((await person()).owed, 0);
  assert.equal((await call('get', '/transactions?type=repaid')).data[0].category_id, null);

  const again = await call('post', '/transactions', { type: 'lent', amount: 50, new_loan: { name: 'ANA' } }, 201);
  assert.equal(again.loan_id, lent.loan_id, 'the same person');
  assert.deepEqual([(await person()).owed, (await person()).due_date], [50, null], 'an old date does not carry over');
  await call('put', `/lending/${lent.loan_id}`, { due_date: today, forgiven: true });
  assert.deepEqual([(await person()).owed, (await person()).due_date, (await person()).forgiven], [0, today, true]);

  const spent = await call('post', '/transactions', { type: 'expense', amount: 300, category_id: rest.category_id, description: 'x' }, 201);
  await call('put', `/transactions/${spent.id}`, { type: 'lent' }, 400);
  const turned = await call('put', `/transactions/${spent.id}`, { type: 'lent', new_loan: { name: 'Ben' } });
  assert.deepEqual([turned.type, turned.category_id, turned.description], ['lent', null, 'x']);
  const older = await call('post', '/lending', { name: 'ben', amount: 70 }, 201);
  assert.deepEqual([older.id, older.lent, older.owed], [turned.loan_id, 370, 370]);
  await call('put', `/transactions/${spent.id}`, { type: 'income' });
  assert.equal((await call('get', '/lending')).data.find(l => l.id === older.id).owed, 70, 'income is not a loan');
  await call('delete', `/lending/${older.id}`);

  for (const wrong of [{ type: 'lent' }, { type: 'repaid' }, { type: 'repaid', new_loan: { name: 'Z' } },
    { type: 'lent', loan_id: lent.loan_id, new_loan: { name: 'Z' } }, { type: 'expense', loan_id: lent.loan_id }]) {
    await call('post', '/transactions', { amount: 5, ...wrong }, 400);
  }
  await call('post', '/transactions', { type: 'lent', amount: 5, loan_id: 99999999 }, 404);
  await call('put', `/transactions/${spent.id}`, { loan_id: lent.loan_id }, 400);
  await call('put', '/lending/99999999', { forgiven: true }, 404);
  await call('put', '/lending/abc', { forgiven: true }, 400);
  await call('post', '/lending', { name: ' ', amount: 5 }, 400);
  const outsider = await request(app).post('/api/auth/register')
    .send({ username: `${who}_l`, email: `${who}_l@example.com`, password: 'SmokeTest123!' });
  const asOutsider = (method, path, body) => request(app)[method](`/api${path}`)
    .set({ Authorization: `Bearer ${outsider.body.token}`, 'X-Client-Date': today }).send(body);
  assert.equal((await asOutsider('get', '/lending')).body.data.length, 0);
  assert.equal((await asOutsider('put', `/lending/${lent.loan_id}`, { name: 'Mine' })).status, 404);
  assert.equal((await asOutsider('delete', `/lending/${lent.loan_id}`)).status, 404);
  assert.equal((await asOutsider('post', '/transactions', { type: 'repaid', amount: 1, loan_id: lent.loan_id })).status, 404);
  assert.equal((await asOutsider('post', '/transactions', { type: 'lent', amount: 1, loan_id: lent.loan_id })).status, 404);
  await pool.query('DELETE FROM users WHERE id = $1', [outsider.body.user.id]);
  assert.equal((await call('get', '/account/export')).loans_given.length, 1);
  for (const t of [lent, back, again, spent, funds]) await call('delete', `/transactions/${t.id}`);
  assert.equal(await person(), undefined, 'with nothing lent there is nobody to list');
  assert.equal((await overview()).total_balance, beforeLending.total_balance - 5000);

  // ── Savings ──────────────────────────────────────────────────────
  // Even with every savings category removed, a contribution counts as saved.
  for (const c of (await list()).filter(c => c.budget_group === 'savings')) await call('delete', `/categories/${c.id}`);
  const goal = await call('post', '/savings', { name: 'Trip', target_amount: 500 }, 201);
  const goalState = async () => (await call('get', '/savings')).data.find(g => g.id === goal.id);
  await call('post', `/savings/${goal.id}/contribute`, { amount: 500 });
  const put = (await call('get', '/transactions?limit=200')).data.find(t => t.savings_goal_id === goal.id);
  assert.deepEqual([put.amount, put.category_name, put.description], [500, 'Savings', 'Savings: Trip']);
  assert.equal((await call('get', '/dashboard/summary')).monthly_saved, 500);
  await call('put', `/transactions/${put.id}`, { amount: 200 });
  assert.deepEqual([(await goalState()).current_amount, (await goalState()).is_completed], [200, false]);
  await call('delete', `/transactions/${put.id}`);
  assert.equal((await goalState()).current_amount, 0);
  const before = (await call('get', '/transactions')).total;
  await call('post', `/savings/${goal.id}/contribute`, { amount: 50, record_transaction: false });
  assert.equal((await call('get', '/transactions')).total, before, 'money saved earlier need not be recorded');

  assert.ok((await call('get', '/account/export')).categories.length > 0);
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM categories WHERE user_id = $1', [userId])).rows[0].n, 0);
  // A later start must not take an account's copies for the defaults.
  await initializeDatabase();
}

// Paid on the 15th and 30th: figures and limits follow the pay, not the month.
// Notes with their files, and the month-ahead planner.
async function notesAndPlanner() {
  const account = async suffix => {
    const who = `notes_${Date.now()}${suffix}`;
    const signup = await request(app).post('/api/auth/register')
      .send({ username: who, email: `${who}@example.com`, password: 'SmokeTest123!' });
    assert.equal(signup.status, 201, JSON.stringify(signup.body));
    const headers = { Authorization: `Bearer ${signup.body.token}`, 'X-Client-Date': today };
    const call = async (method, path, body, status = 200) => {
      const res = await request(app)[method](`/api${path}`).set(headers).send(body);
      assert.equal(res.status, status, `${method.toUpperCase()} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    };
    return { id: signup.body.user.id, headers, call };
  };
  const { id: userId, headers, call } = await account('');
  const other = await account('b');

  // ── Notes ────────────────────────────────────────────────────────
  const note = await call('post', '/notes', { title: 'Lease', body: '50% deposit_paid https://example.com' }, 201);
  const later = await call('post', '/notes', { title: 'Second' }, 201);
  const file = Buffer.from(Array.from({ length: 200000 }, (_, i) => i % 256));
  const upload = (who, noteId, body, name = 'Résumé (final).pdf') =>
    request(app).post(`/api/notes/${noteId}/attachments`).set(who)
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', encodeURIComponent(name)).set('X-File-Type', encodeURIComponent('application/pdf'))
      .send(body);
  const added = await upload(headers, note.id, file);
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.deepEqual([added.body.name, added.body.size, added.body.mime_type], ['Résumé (final).pdf', file.length, 'application/pdf']);
  const fetched = await request(app).get(`/api/notes/${note.id}/attachments/${added.body.id}`).set(headers)
    .buffer(true).parse((res, done) => { const parts = []; res.on('data', p => parts.push(p)); res.on('end', () => done(null, Buffer.concat(parts))); });
  assert.equal(Buffer.compare(fetched.body, file), 0, 'a file comes back byte for byte');
  assert.equal((await upload(headers, note.id, Buffer.alloc(3 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await upload(headers, 99999999, file)).status, 404);

  // All accounts together: a tiny limit refuses even a small file.
  process.env.MAX_TOTAL_FILE_MB = '0.000001';
  const full = await upload(headers, note.id, file);
  delete process.env.MAX_TOTAL_FILE_MB;
  assert.equal(full.status, 400, 'the site-wide file limit is enforced');
  assert.match(full.body.error, /storage for this site is full/);

  let notes = await call('get', '/notes');
  assert.deepEqual(notes.map(n => n.title), ['Lease', 'Second'], 'adding a file counts as editing');
  assert.equal(notes[0].attachments.length, 1);
  assert.equal(notes[0].attachments[0].data, undefined, 'the list leaves the bytes out');
  await call('put', `/notes/${later.id}`, { pinned: true });
  assert.deepEqual((await call('get', '/notes')).map(n => n.title), ['Second', 'Lease']);
  assert.deepEqual((await call('get', '/notes?q=50%25')).map(n => n.title), ['Lease']);
  assert.deepEqual((await call('get', '/notes?q=r%C3%A9sum%C3%A9')).map(n => n.title), ['Lease'], 'file names are searched');
  assert.equal((await call('get', '/notes?q=deposit%25')).length, 0, '% is not a wildcard');

  assert.equal((await other.call('get', '/notes')).length, 0);
  await other.call('put', `/notes/${note.id}`, { title: 'Mine' }, 404);
  await other.call('delete', `/notes/${note.id}`, undefined, 404);
  await other.call('get', `/notes/${note.id}/attachments/${added.body.id}`, undefined, 404);
  await other.call('delete', `/notes/${note.id}/attachments/${added.body.id}`, undefined, 404);
  assert.equal((await upload(other.headers, note.id, file)).status, 404);

  // ── Budget planning ──────────────────────────────────────────────
  const cats = await call('get', '/categories');
  const named = name => cats.find(c => c.name === name).id;
  const utilities = named('Utilities');
  const salary = named('Salary');
  const thisMonth = today.slice(0, 7);
  const monthAfter = (month, by) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);
  const next = monthAfter(thisMonth, 1);
  const planned = (who = call) => who('get', `/planner?date=${next}-15`);
  const figures = p => [p.income, p.bills, p.everyday, p.left];

  await call('post', '/transactions', { type: 'income', amount: 30000, category_id: salary, date: today }, 201);
  await call('post', '/transactions', { type: 'expense', amount: 1200, category_id: named('Dining Out'), date: today }, 201);
  await call('post', '/transactions', { type: 'expense', amount: 150, category_id: utilities, date: today }, 201);
  const bill = await call('post', '/bills', {
    item_type: 'bill', name: 'Power', amount: 2000, due_date: `${thisMonth}-28`, category_id: utilities, repeat_monthly: true,
  }, 201);
  await call('post', '/debts', { name: 'Card', total_amount: 5000, current_balance: 5000, minimum_payment: 500, due_date: 10 }, 201);

  let plan = await planned();
  assert.equal(plan.lines.find(l => l.name === 'Card').category_id, named('Debt Payment'), 'its limit covers the debt');
  assert.equal(plan.month, next);
  assert.deepEqual(plan.lines.map(l => [l.name, l.date]), [['Card', `${next}-10`], ['Power', `${next}-28`]]);
  assert.equal(plan.periods[0].estimated, 30000, 'the last salary is expected again');
  assert.deepEqual(figures(plan.periods[0]), [30000, 2500, 0, 27500]);

  await call('put', '/planner/excluded', { month: next, source: 'bill', ref_id: bill.id, excluded: true });
  await call('put', '/planner/excluded', { month: next, source: 'bill', ref_id: bill.id, excluded: true });
  assert.equal((await planned()).periods[0].bills, 500);
  await call('post', `/bills/${bill.id}/pay-or-buy`, { create_transaction: true, date: today });
  const power = (await planned()).lines.find(l => l.name === 'Power');
  assert.equal(power.excluded, true, 'it stays left out once paid and repeated');
  await call('put', '/planner/excluded', { month: next, source: 'bill', ref_id: power.ref_id, excluded: false });

  // Limits from the usual spending include the bill of the same category.
  assert.deepEqual(await call('post', '/planner/fill', { date: `${next}-15` }), { added: 2 });
  assert.deepEqual(await call('post', '/planner/fill', { date: `${next}-15` }), { added: 0 });
  const limits = (await call('get', `/budgets?date=${next}-15`)).data;
  assert.equal(limits.find(b => b.category_id === utilities).amount, 2150, 'the bill just paid is not counted twice');
  assert.deepEqual(figures((await planned()).periods[0]), [30000, 2500, 1350, 26150]);

  const extra = await call('post', '/planner/items', { month: next, name: 'Freelance', amount: 800.5 }, 201);
  assert.equal(extra.amount, 800.5);
  assert.equal((await planned()).periods[0].income, 30800.5);
  const typed = await call('post', '/planner/items', { month: next, name: 'Salary', amount: 31000 }, 201);
  await call('put', `/planner/items/${typed.id}`, { amount: 32000 });
  await call('put', '/planner/items/99999999', { amount: 900 }, 404);
  assert.equal((await planned()).periods[0].income, 32800.5);

  // With paydays the month follows the pay periods.
  await call('put', '/account/paydays', { days: [15, 30] });
  plan = await planned();
  assert.deepEqual([plan.month, plan.slot, plan.periods.length], [next, 2, 2]);
  assert.equal(plan.periods.reduce((total, p) => total + p.bills, 0), 2500);
  assert.ok((await call('post', '/planner/fill', { date: `${next}-15` })).added >= 1);
  assert.ok((await planned()).periods[1].everyday > 0);
  await call('put', '/account/paydays', { days: [] });

  assert.equal((await planned(other.call)).items.length, 0);
  await other.call('put', `/planner/items/${extra.id}`, { amount: 1 }, 404);
  await other.call('delete', `/planner/items/${extra.id}`, undefined, 404);

  const exported = await call('get', '/account/export');
  assert.equal(exported.notes.length, 2);
  assert.equal(exported.note_attachments.length, 1);
  assert.equal(exported.note_attachments[0].data, undefined);
  assert.equal(exported.plan_items.length, 2);
  await call('delete', `/planner/items/${extra.id}`);

  await call('delete', `/notes/${note.id}/attachments/${added.body.id}`);
  assert.equal((await upload(headers, note.id, file, 'again.bin')).status, 201);
  await call('delete', `/notes/${note.id}`);
  assert.equal((await pool.query('SELECT COUNT(*) FROM note_attachments WHERE user_id = $1', [userId])).rows[0].count, '0');

  await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [[userId, other.id]]);
  const left = await pool.query(
    'SELECT (SELECT COUNT(*) FROM notes WHERE user_id = $1) + (SELECT COUNT(*) FROM plan_items WHERE user_id = $1) + (SELECT COUNT(*) FROM plan_exclusions WHERE user_id = $1) AS n',
    [userId],
  );
  assert.equal(Number(left.rows[0].n), 0, 'deleting an account deletes its notes and plans');
}

async function payPeriods() {
  const who = `pay_${Date.now()}`;
  const signup = await request(app).post('/api/auth/register')
    .send({ username: who, email: `${who}@example.com`, password: 'SmokeTest123!' });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const headers = { Authorization: `Bearer ${signup.body.token}`, 'X-Client-Date': today };
  const call = async (method, path, body, status = 200) => {
    const res = await request(app)[method](`/api${path}`).set(headers).send(body);
    assert.equal(res.status, status, `${method.toUpperCase()} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };
  const food = (await call('get', '/categories')).find(c => c.name === 'Dining Out').id;
  const view = date => call('get', `/budgets?date=${date}`);
  const limit = (amount, date, rollover = false) =>
    call('post', '/budgets', { category_id: food, amount, date, rollover }, 201);
  const spend = (amount, date) => call('post', '/transactions', { type: 'expense', amount, category_id: food, date }, 201);

  // A limit set while going by the calendar.
  const monthly = await limit(1000, '2032-12-01');
  assert.deepEqual((await view('2032-12-13')).period, { start: '2032-12-01', end: '2032-12-31', paydays: [] });

  for (const days of [[30, 30], [28, 30], [1, 2, 3], [0]]) await call('put', '/account/paydays', { days }, 400);
  await call('put', '/account/paydays', { days: [15] });
  assert.deepEqual((await view('2032-12-20')).period, { start: '2032-12-15', end: '2033-01-13', paydays: [15] },
    'one day makes a month from then; 15 January is a Saturday');
  assert.deepEqual((await call('put', '/account/paydays', { days: [30, 15] })).days, [15, 30]);

  await spend(100, '2032-11-30');
  await spend(50, '2032-12-15');
  let page = await view('2032-12-13');
  assert.deepEqual(page.period, { start: '2032-11-30', end: '2032-12-14', paydays: [15, 30] });
  assert.deepEqual(page.data.map(r => [r.amount, r.spent]), [[1000, 100]], 'the old limit falls in this pay period');
  assert.equal((await limit(500, '2032-12-13', true)).id, monthly.id, 'changed in place, not added beside it');

  page = await view('2032-12-20');
  assert.deepEqual(page.data.map(r => [r.amount, r.carried, r.spent, r.id]), [[0, 400, 50, null]], 'the rest carries over');
  assert.equal((await call('post', '/budgets/copy', { date: '2032-12-20' })).copied, 1);
  assert.equal((await call('post', '/budgets/copy', { date: '2032-12-20' })).copied, 0);
  await limit(700, '2032-12-31');
  assert.equal((await view('2032-12-30')).data[0].amount, 700, 'two pay periods can begin in one month');
  assert.equal((await view('2032-12-20')).data[0].amount, 500);
  assert.equal((await view('2033-02-28')).period.start, '2033-02-28', 'the 30th falls on the last day of February');
  assert.equal((await view('2033-02-27')).period.start, '2033-02-15');
  assert.equal((await view('2030-12-13')).period.start, '2030-12-13', 'the 15th is a Sunday, expected the Friday');

  // Pay that arrives early starts the period on the day it was recorded.
  const salary = (await call('get', '/categories')).find(c => c.name === 'Salary').id;
  assert.equal((await view('2032-12-29')).period.start, '2032-12-15');
  await call('post', '/transactions', { type: 'income', amount: 1, category_id: salary, date: '2032-12-27' }, 201);
  const early = await view('2032-12-29');
  assert.equal(early.period.start, '2032-12-27');
  assert.equal(early.data[0].amount, 700, 'the limit set for this pay period stays in it');

  // Two pay periods joined into one keep their limits, the later one counting.
  const join = (date, joined, status = 200) => call('put', '/budgets/join', { date, joined }, status);
  assert.equal((await view('2032-12-20')).join.joined, false);
  await join('2032-12-20', true);
  await join('2032-12-20', true);
  let pair = await view('2033-01-05');
  assert.deepEqual([pair.period.start, pair.period.end, pair.join.joined], ['2032-12-15', '2033-01-13', true]);
  assert.deepEqual(pair.data.map(r => r.amount), [700]);
  assert.equal((await view('2032-12-05')).join, null, 'the next one is already part of a pair');
  await join('2032-12-05', true, 409);
  await join('soon', true, 400);
  const whole = await call('get', '/planner?date=2033-01-05');
  assert.deepEqual([whole.month, whole.slot, whole.periods[1].end], ['2032-12', 2, '2033-01-13']);
  // Income expected in the second half belongs to the pair, and to January once split.
  const hoped = await call('post', '/planner/items', { month: '2033-01', name: 'Refund', amount: 300, pay_slot: 1 }, 201);
  assert.deepEqual((await call('get', '/planner?date=2032-12-20')).items.map(i => [i.id, i.pay_slot]), [[hoped.id, 2]]);
  assert.deepEqual((await call('get', '/account/export')).account.joined_paydays, ['2032-12-30']);
  await join('2033-01-05', false);
  pair = await view('2032-12-20');
  assert.deepEqual([pair.period.end, pair.data[0].amount, pair.join.joined], ['2032-12-26', 500, false]);
  assert.deepEqual((await call('get', '/planner?date=2033-01-05')).items.map(i => i.pay_slot), [1]);
  await call('delete', `/planner/items/${hoped.id}`);

  // The Overview covers the pay period that today is in.
  const summary = () => call('get', '/dashboard/summary');
  const { period } = await summary();
  assert.ok(period.start <= today && today <= period.end && period.next_payday > period.end);
  const dayBefore = new Date(Date.parse(`${period.start}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  await call('post', '/transactions', { type: 'income', amount: 2500, date: period.start }, 201);
  await call('post', '/transactions', { type: 'income', amount: 9999, date: dayBefore }, 201);
  const now = await summary();
  assert.deepEqual([now.monthly_income, now.budget_income], [2500, 2500]);
  assert.equal(now.monthly_trend.find(t => t.start === period.start).income, 2500);
  assert.ok(now.monthly_trend.some(t => t.income === 9999 && t.start < period.start));
  // The pay period before today's is complete, so the big picture uses it.
  assert.ok(now.outlook.days_left > 0 && now.overall.periods === 1 && now.overall.to < period.start);
  assert.equal(now.overall.monthly_income, 9999 * 2, 'one of two paydays is half a month');
  assert.ok(now.recorded.since <= dayBefore && now.recorded.borrowed === 0 && now.recorded.categories.length > 0);

  assert.deepEqual((await call('get', '/account/export')).account.pay_days, [15, 30]);
  await join(today, true);
  const longer = await summary();
  assert.ok(longer.period.start === period.start && longer.period.end > period.end && longer.outlook.days_left > now.outlook.days_left);
  assert.equal(longer.monthly_income, now.monthly_income);
  await join(today, false);
  assert.deepEqual((await summary()).period, now.period);
  assert.deepEqual((await call('put', '/account/paydays', { days: [] })).days, []);
  assert.equal((await view('2032-12-13')).period.start, '2032-12-01');
}

// Wallets, set-aside money, carried-over limits, monthly bills and withdrawals.
async function moneyPlanning() {
  const who = `plan_${Date.now()}`;
  const signup = await request(app).post('/api/auth/register')
    .send({ username: who, email: `${who}@example.com`, password: 'SmokeTest123!' });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const userId = signup.body.user.id;
  const headers = { Authorization: `Bearer ${signup.body.token}`, 'X-Client-Date': today };
  const call = async (method, path, body, status = 200) => {
    const res = await request(app)[method](`/api${path}`).set(headers).send(body);
    assert.equal(res.status, status, `${method.toUpperCase()} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };
  const categories = await call('get', '/categories');
  const id = name => categories.find(c => c.name === name).id;
  const all = async () => (await call('get', '/transactions?limit=200')).data;
  const summary = () => call('get', '/dashboard/summary');
  const [year, month] = today.split('-').map(Number);
  const lastMonth = month === 1 ? `${year - 1}-12-15` : `${year}-${String(month - 1).padStart(2, '0')}-15`;

  // ── Wallets ──────────────────────────────────────────────────────
  const cash = await call('post', '/wallets', { name: 'Cash', opening_balance: 1000 }, 201);
  const bank = await call('post', '/wallets', { name: 'Bank' }, 201);
  await call('post', '/transactions', { type: 'income', amount: 20000, category_id: id('Salary') }, 201);
  await call('post', '/wallets/transfers', { to_wallet_id: bank.id, amount: 15000 }, 201);
  await call('post', '/wallets/transfers', { from_wallet_id: bank.id, to_wallet_id: cash.id, amount: 2000 }, 201);
  await call('post', '/wallets/transfers', { from_wallet_id: cash.id, to_wallet_id: cash.id, amount: 1 }, 400);
  await call('post', '/transactions', { type: 'expense', amount: 300, category_id: id('Dining Out'), wallet_id: cash.id }, 201);
  await call('post', '/transactions', { type: 'expense', amount: 1, wallet_id: 999999 }, 400);
  let wallets = await call('get', '/wallets');
  assert.deepEqual(wallets.data.map(w => w.balance), [2700, 13000]);
  assert.deepEqual([wallets.total, wallets.unassigned], [20700, 5000]);
  assert.equal((await summary()).total_balance, 20700, 'wallet money and the balance agree');
  assert.equal((await all()).find(t => t.amount === 300).wallet_name, 'Cash');

  // ── Limits that carry over ───────────────────────────────────────
  await call('post', '/budgets', { category_id: id('Transportation'), amount: 2000, date: lastMonth, rollover: true }, 201);
  await call('post', '/budgets', { category_id: id('Dining Out'), amount: 1000, date: lastMonth }, 201);
  await call('post', '/transactions', { type: 'expense', amount: 500, category_id: id('Transportation'), date: lastMonth }, 201);
  const view = async () => (await call('get', `/budgets?date=${today}`)).data;
  let rows = await view();
  assert.deepEqual(rows.map(r => [r.category_name, r.amount, r.carried, r.id]), [['Transportation', 0, 1500, null]],
    'only the limit that carries over reaches this month');
  assert.equal((await call('post', '/budgets/copy', { date: today })).copied, 2);
  assert.equal((await call('post', '/budgets/copy', { date: today })).copied, 0, 'copying twice adds nothing');
  rows = await view();
  assert.deepEqual(rows.map(r => [r.category_name, r.amount, r.carried, r.spent]),
    [['Transportation', 2000, 1500, 0], ['Dining Out', 1000, 0, 300]]);

  // ── Reserved and free to spend ───────────────────────────────────
  // Limits left: 3500 + 700. A 900 bill inside Dining Out's limit is partly covered.
  const meal = await call('post', '/bills',
    { item_type: 'bill', name: 'Catering', amount: 900, due_date: today, category_id: id('Dining Out') }, 201);
  const rent = await call('post', '/bills', { item_type: 'bill', name: 'Rent', amount: 5000, due_date: today }, 201);
  const gift = await call('post', '/reserves', { name: 'Gift', amount: 1200 }, 201);
  // Neither of these is due yet, so neither is held back.
  await call('post', '/bills', { item_type: 'bill', name: 'Later', amount: 999, due_date: '2099-01-01' }, 201);
  await call('post', '/bills', { item_type: 'bill', name: 'Someday', amount: 888 }, 201);
  let now = await summary();
  assert.deepEqual(now.reserved, { budgets: 4200, bills: 5200, set_aside: 1200, total: 10600 });
  assert.equal(now.free_to_spend, now.total_balance - 10600);

  await call('post', `/reserves/${gift.id}/spend`, { amount: 5000 }, 400);
  const bought = (await call('post', `/reserves/${gift.id}/spend`,
    { amount: 200, category_id: id('Dining Out'), wallet_id: cash.id }, 201)).transaction;
  now = await summary();
  assert.equal(now.reserved.set_aside, 1000);
  assert.equal(now.reserved.budgets, 4200, 'spending set-aside money leaves the limits alone');
  await call('delete', `/transactions/${bought.id}`);
  assert.equal((await summary()).reserved.set_aside, 1200, 'deleting the expense sets the money aside again');
  await call('put', `/reserves/${gift.id}`, { amount: 100 });
  await call('delete', `/reserves/${gift.id}`);
  await call('delete', `/bills/${meal.id}`);
  await call('delete', `/bills/${rent.id}`);

  // ── Paying a different amount, and monthly bills ─────────────────
  const power = await call('post', '/bills',
    { item_type: 'bill', name: 'Power', amount: 1500, due_date: '2027-01-31', repeat_monthly: true }, 201);
  const bills = async () => (await call('get', '/bills')).data.filter(b => b.name === 'Power');
  const paid = (await call('post', `/bills/${power.id}/pay-or-buy`,
    { amount: 1725.5, date: lastMonth, wallet_id: bank.id })).transaction;
  assert.deepEqual([paid.amount, paid.date, paid.wallet_id], [1725.5, lastMonth, bank.id]);
  let list = await bills();
  const next = list.find(b => b.status === 'pending');
  assert.deepEqual([next.due_date, next.amount, next.repeat_monthly], ['2027-02-28', 1500, true]);
  assert.equal(list.find(b => b.id === power.id).amount, 1725.5);
  await call('put', `/bills/${next.id}`, { due_date: '2027-02-28', amount: 1500 });
  await call('post', `/bills/${next.id}/pay-or-buy`, {});
  const third = (await bills()).find(b => b.status === 'pending');
  assert.equal(third.due_date, '2027-03-31', 'back to the 31st after a short month');
  await call('put', `/bills/${next.id}`, { status: 'pending', remove_payment: true });
  assert.ok(!(await bills()).some(b => b.id === third.id), 'reopening removes the next month');
  await call('delete', `/transactions/${paid.id}`);
  list = await bills();
  assert.deepEqual(list.map(b => [b.id, b.status]), [[power.id, 'pending']], 'deleting the payment does too');

  // ── Monthly items that end ───────────────────────────────────────
  const owed = async () => [
    (await call('get', '/bills')).total_pending_bills, (await summary()).pending_bills_total,
  ];
  const [pageBefore, overviewBefore] = await owed();
  const plan = await call('post', '/bills',
    { item_type: 'bill', name: 'Plan', amount: 500, due_date: '2027-01-10', repeat_monthly: true, repeat_left: 2 }, 201);
  const pendingPlan = async () => (await call('get', '/bills')).data.filter(b => b.name === 'Plan' && b.status === 'pending');
  assert.deepEqual(await owed(), [pageBefore + 1000, overviewBefore + 1000], 'both payments are owed');
  await call('post', `/bills/${plan.id}/pay-or-buy`, {});
  const [last] = await pendingPlan();
  assert.deepEqual([last.repeat_left, last.due_date], [1, '2027-02-10']);
  await call('post', `/bills/${last.id}/pay-or-buy`, {});
  assert.deepEqual(await pendingPlan(), [], 'nothing follows the last payment');
  const ended = await call('put', `/bills/${plan.id}`, { repeat_monthly: false });
  assert.equal(ended.repeat_left, null);
  await call('post', '/bills', { item_type: 'bill', name: 'Bad', amount: 1, repeat_monthly: true, repeat_left: 0 }, 400);

  // ── Savings withdrawals ──────────────────────────────────────────
  const goal = await call('post', '/savings', { name: 'Trip', target_amount: 5000 }, 201);
  const start = await summary();
  await call('post', `/savings/${goal.id}/contribute`, { amount: 3000 });
  await call('post', `/savings/${goal.id}/withdraw`, { amount: 3001 }, 400);
  assert.equal((await call('post', `/savings/${goal.id}/withdraw`, { amount: 1000 })).current_amount, 2000);
  const planned = await call('get', `/planner?date=${today}`);
  assert.equal(planned.periods[planned.slot - 1].received, (await call('get', '/dashboard/summary')).monthly_income,
    'the plan and the Overview agree on income');
  now = await summary();
  assert.equal(now.total_balance, start.total_balance - 2000);
  assert.equal(now.total_saved, start.total_saved + 2000);
  assert.equal(now.monthly_saved, start.monthly_saved + 2000);
  assert.equal(now.monthly_income, start.monthly_income, 'money coming back is not income');
  assert.equal(now.budget_income, start.budget_income);
  const out = (await all()).find(t => t.savings_goal_id === goal.id && t.type === 'income');
  await call('put', `/transactions/${out.id}`, { amount: 1500 });
  const goalNow = async () => (await call('get', '/savings')).data.find(g => g.id === goal.id).current_amount;
  assert.equal(await goalNow(), 1500);
  await call('delete', `/transactions/${out.id}`);
  assert.equal(await goalNow(), 3000);

  // Spending money kept in a goal counts from its day, in the balance or not.
  const unkept = await summary();
  const nextDay = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const marked = await call('put', `/savings/${goal.id}`, { spend_from: today });
  assert.equal(marked.spend_from, today);
  const keptNow = await summary();
  assert.deepEqual([keptNow.outlook.left, keptNow.free_to_spend, keptNow.total_balance],
    [unkept.outlook.left + 3000, unkept.free_to_spend + 3000, unkept.total_balance]);
  assert.deepEqual(keptNow.outlook.kept, [{ name: 'Trip', amount: 3000, from: today }]);
  await call('put', `/savings/${goal.id}`, { spend_from: nextDay });
  const keptLater = await summary();
  if (nextDay < keptLater.period.next_payday) {
    assert.deepEqual(keptLater.outlook.stages.map(s => [s.from, s.days > 0]), [[today, true], [nextDay, true]]);
    assert.equal(keptLater.outlook.left, keptNow.outlook.left);
  }
  await call('put', `/savings/${goal.id}`, { name: 'Trip' });
  assert.equal((await call('get', '/savings')).data.find(g => g.id === goal.id).spend_from, nextDay, 'left as it was');
  await call('put', `/savings/${goal.id}`, { spend_from: 'soon' }, 400);
  await call('put', `/savings/${goal.id}`, { spend_from: null });
  assert.equal((await summary()).outlook.left, unkept.outlook.left);
  const direct = await call('post', '/savings', { name: 'Later', target_amount: 5, spend_from: nextDay }, 201);
  assert.equal(direct.spend_from, nextDay);
  await call('delete', `/savings/${direct.id}`);

  // ── Debt due day ─────────────────────────────────────────────────
  const debt = await call('post', '/debts', { name: 'Card', total_amount: 900, current_balance: 900, due_date: 15 }, 201);
  assert.deepEqual((await summary()).due_debts.map(d => [d.name, d.due_day, d.paid_this_month]), [['Card', 15, false]]);
  await call('post', `/debts/${debt.id}/pay`, { amount: 100, wallet_id: cash.id }, 201);
  assert.equal((await summary()).due_debts[0].paid_this_month, true);

  // ── Deleting a wallet, and the export ────────────────────────────
  const total = (await call('get', '/wallets')).total;
  await call('delete', `/wallets/${bank.id}`);
  wallets = await call('get', '/wallets');
  assert.equal(wallets.total, total, 'its records stay, in no wallet');
  const exported = await call('get', '/account/export');
  assert.ok(exported.wallets.length === 1 && exported.wallet_transfers.length === 2);

  // Another account cannot use these wallets
  const stranger = await request(app).post('/api/auth/register')
    .send({ username: `${who}_b`, email: `${who}_b@example.com`, password: 'SmokeTest123!' });
  const theirs = { Authorization: `Bearer ${stranger.body.token}`, 'X-Client-Date': today };
  assert.equal((await request(app).post('/api/transactions').set(theirs)
    .send({ type: 'expense', amount: 1, wallet_id: cash.id })).status, 400);
  assert.equal((await request(app).delete(`/api/wallets/${cash.id}`).set(theirs)).status, 404);
  await pool.query('DELETE FROM users WHERE id IN ($1, $2)', [userId, stranger.body.user.id]);
}

// Export, change password, sign out everywhere, and delete the account, the
// way the Account page does. Ends with the account deleted.
async function accountSettings({ name, call, userId, firstSession }) {
  const login = async password => request(app).post('/api/auth/login').send({ identifier: name, password });
  const asSession = token => ({ Authorization: `Bearer ${token}`, 'X-Client-Date': today });

  // The export holds every table's rows, and never the password hash.
  const exported = await call('get', '/account/export');
  assert.equal(exported.format, 'oneharbor-export');
  assert.equal(exported.account.username, name);
  assert.ok(exported.transactions.length > 0 && exported.dishes.length > 0 && exported.dish_ingredients.length > 0, 'export has the data');
  assert.ok(!JSON.stringify(exported).includes('password_hash'), 'export leaves out the password hash');

  // Changing the password ends every older session and keeps this one.
  const other = (await login('SmokeTest123!')).body.token;
  await new Promise(resolve => setTimeout(resolve, 1100)); // a session issued in an earlier second
  const changed = await request(app).post('/api/account/password').set(firstSession)
    .send({ current_password: 'SmokeTest123!', new_password: 'NewSmoke456!' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal((await request(app).get('/api/transactions').set(asSession(other))).status, 401, 'older session ended');
  assert.equal((await request(app).get('/api/transactions').set(firstSession)).status, 401, 'the token used to change it was replaced');
  const current = asSession(changed.body.token);
  assert.equal((await request(app).get('/api/transactions').set(current)).status, 200, 'the new session works');
  assert.equal((await login('SmokeTest123!')).status, 401, 'old password refused');
  assert.equal((await login('NewSmoke456!')).status, 200, 'new password works');
  const wrong = await request(app).post('/api/account/password').set(current)
    .send({ current_password: 'nope', new_password: 'Another789!' });
  assert.equal(wrong.status, 400, 'a wrong current password does not end the session');

  // Signing out everywhere ends every session, including the one that asked.
  const phone = (await login('NewSmoke456!')).body.token;
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal((await request(app).post('/api/account/logout-all').set(current)).status, 200);
  assert.equal((await request(app).get('/api/transactions').set(current)).status, 401);
  assert.equal((await request(app).get('/api/transactions').set(asSession(phone))).status, 401);
  const fresh = asSession((await login('NewSmoke456!')).body.token);
  assert.equal((await request(app).get('/api/transactions').set(fresh)).status, 200, 'signing in again works');

  // An administrator looked at this account once. Deleting it keeps that record.
  const admin = await pool.query(
    "INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, 'x', 'admin') RETURNING id",
    [`${name}_admin`, `${name}_admin@example.com`],
  );
  const adminId = admin.rows[0].id;
  const audit = await pool.query(
    "INSERT INTO admin_access_log (admin_user_id, target_user_id, action) VALUES ($1, $2, 'view_overview') RETURNING id",
    [adminId, userId],
  );

  assert.equal((await request(app).delete('/api/account').set(fresh).send({ password: 'wrong' })).status, 400);
  assert.equal((await request(app).delete('/api/account').set(fresh).send({ password: 'NewSmoke456!' })).status, 200);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE id = $1', [userId])).rows.length, 0, 'account deleted');
  assert.equal((await pool.query('SELECT COUNT(*) FROM transactions WHERE user_id = $1', [userId])).rows[0].count, '0');
  assert.equal((await request(app).get('/api/transactions').set(fresh)).status, 401, 'a deleted account has no sessions');
  assert.equal((await login('NewSmoke456!')).status, 401);
  const kept = await pool.query('SELECT target_user_id FROM admin_access_log WHERE id = $1', [audit.rows[0].id]);
  assert.deepEqual(kept.rows, [{ target_user_id: null }], 'the audit record stays, unlinked');

  await pool.query('DELETE FROM admin_access_log WHERE admin_user_id = $1', [adminId]);
  await pool.query('DELETE FROM users WHERE id = $1', [adminId]);
}

async function main() {
  await initializeDatabase();
  await initializeDatabase(); // must be safe to repeat

  // Counters persist in the database, so a rerun would inherit the last run's.
  await pool.query('DELETE FROM rate_limits');
  await rateLimits();
  await categoriesAndSync();
  await moneyPlanning();
  await payPeriods();
  await pool.query('DELETE FROM rate_limits');
  await notesAndPlanner();

  const name = `smoke_${Date.now()}`;
  const registration = await request(app)
    .post('/api/auth/register')
    .send({ username: name, email: `${name}@example.com`, password: 'SmokeTest123!' });
  assert.equal(registration.status, 201, JSON.stringify(registration.body));
  const headers = { Authorization: `Bearer ${registration.body.token}`, 'X-Client-Date': today };

  const call = async (method, path, body, status = 200) => {
    const res = await request(app)[method](`/api${path}`).set(headers).send(body);
    assert.equal(res.status, status, `${method.toUpperCase()} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };

  // Logging out ends that session everywhere, and only that session.
  const second = await request(app).post('/api/auth/login').send({ identifier: name, password: 'SmokeTest123!' });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const secondAuth = { Authorization: `Bearer ${second.body.token}` };
  assert.equal((await request(app).get('/api/transactions').set(secondAuth)).status, 200);
  assert.equal((await request(app).post('/api/auth/logout').set(secondAuth)).status, 200);
  assert.equal((await request(app).get('/api/transactions').set(secondAuth)).status, 401, 'a logged-out token is refused');
  assert.equal((await request(app).get('/api/auth/me').set(secondAuth)).body.authenticated, false);
  await call('get', '/transactions'); // the first session is untouched

  const categories = await call('get', '/categories');
  const category = label => {
    const found = categories.find(c => c.name === label);
    assert.ok(found, `missing category ${label}`);
    return found;
  };
  assert.equal(category('Tithes & Giving').budget_group, 'tithes');
  assert.equal(category('Debt Payment').budget_group, 'debt_payments');
  assert.equal(categories.length, new Set(categories.map(c => c.name)).size, 'duplicate categories');

  // Transactions and dates
  await call('post', '/transactions', { type: 'income', amount: 50000, category_id: category('Salary').id }, 201);
  const tx = await call('post', '/transactions',
    { type: 'expense', amount: 1200, category_id: category('Debt Payment').id, date: today }, 201);
  assert.equal(tx.date, today, 'DATE must round-trip unchanged');

  // Budgets, including the debt_payments -> savings rollup
  const [year, month] = today.split('-').map(Number);
  const budget = await call('post', '/budgets',
    { category_id: category('Debt Payment').id, amount: 3000, month, year }, 201);
  const budgets = await call('get', `/budgets?date=${today}`);
  assert.equal(budgets.groups.savings.spent, 1200);
  await call('delete', `/budgets/${budget.id}`);

  // Bills: pay, reopen keeping the expense, pay, reopen removing it
  const bill = await call('post', '/bills',
    { item_type: 'bill', name: 'Power', amount: 500, due_date: today, category_id: category('Utilities').id }, 201);
  assert.equal(bill.due_date, today);
  const paid = await call('post', `/bills/${bill.id}/pay-or-buy`, {});
  assert.equal(paid.transaction.date, today);
  await call('post', `/bills/${bill.id}/pay-or-buy`, {}, 409);
  const expenses = async () => (await call('get', '/transactions?type=expense')).total;
  assert.equal(await expenses(), 2);
  await call('put', `/bills/${bill.id}`, { status: 'pending' });
  assert.equal(await expenses(), 2, 'reopening keeps the expense by default');
  await call('post', `/bills/${bill.id}/pay-or-buy`, {});
  await call('put', `/bills/${bill.id}`, { status: 'pending', remove_payment: true });
  assert.equal(await expenses(), 2, 'remove_payment deletes only the linked expense');

  const free = await call('post', '/bills', { item_type: 'to_buy', name: 'Free', amount: 0 }, 201);
  const freeResult = await call('post', `/bills/${free.id}/pay-or-buy`, {});
  assert.equal(freeResult.transaction, null);
  assert.equal(freeResult.item.status, 'completed');

  // Savings completion follows the amounts
  const goal = await call('post', '/savings', { name: 'Fund', target_amount: 1000, current_amount: 1000 }, 201);
  assert.equal(goal.is_completed, true);
  assert.equal((await call('put', `/savings/${goal.id}`, { target_amount: 2000 })).is_completed, false);
  assert.equal((await call('put', `/savings/${goal.id}`, { current_amount: 2500 })).is_completed, true);

  // Debts and payoff
  const debt = await call('post', '/debts',
    { name: 'Card', total_amount: 1000, current_balance: 1000, minimum_payment: 500 }, 201);
  assert.equal((await call('get', '/debts/payoff?method=snowball')).total_months, 2);
  const cleared = await call('put', `/debts/${debt.id}`, { current_balance: 0 });
  assert.equal(cleared.total_amount, 1000);

  // Dashboard
  const summary = await call('get', '/dashboard/summary');
  assert.equal(summary.monthly_income, 50000);
  assert.equal(summary.budget_income, 50000);
  assert.ok(summary.upcoming_bills.every(b => b.due_date === null || /^\d{4}-\d{2}-\d{2}$/.test(b.due_date)));

  // Money filed under savings is set aside, not spent
  await call('post', '/transactions', { type: 'expense', amount: 10000, category_id: category('Savings').id }, 201);
  const after = await call('get', '/dashboard/summary');
  assert.equal(after.monthly_expenses, 1700);
  assert.equal(after.monthly_saved, 10000);
  assert.equal(after.total_saved, 10000);
  assert.equal(after.total_balance, 50000 - 1700 - 10000);
  assert.ok(!after.spending_by_category.some(c => c.name === 'Savings'));
  assert.equal(after.monthly_trend.at(-1).saved, 10000);
  assert.equal(after.monthly_trend.at(-1).expenses, 1700);
  assert.equal(after.health_score, 100, JSON.stringify(after.health_factors));
  assert.deepEqual([after.outlook.due.total, after.outlook.left], [500, after.total_balance - 500],
    'the bill due today is still to pay');
  assert.equal(after.overall.periods, 0, 'an estimate until a month is complete');
  assert.equal(after.month_trend.at(-1).expenses, 1700);

  // Overdue bills and debt payments lower the score
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  await call('post', '/bills', { item_type: 'bill', name: 'Late', amount: 100, due_date: yesterday }, 201);
  await call('post', '/debts', { name: 'Loan', total_amount: 90000, current_balance: 90000, minimum_payment: 10000 }, 201);
  const worse = await call('get', '/dashboard/summary');
  assert.deepEqual(worse.health_factors.map(f => f.points), [30, 10, 5, 25], JSON.stringify(worse.health_factors));
  assert.equal(worse.overall.net_worth, worse.overall.money_kept - worse.active_debts_total);
  assert.deepEqual(worse.outlook.due.items.map(i => [i.name, i.amount, i.overdue]),
    [['Late', 100, true], ['Power', 500, false], ['Loan', 10000, false]]);
  assert.equal(worse.outlook.left, after.outlook.left - 10100);
  assert.equal(worse.outlook.next.due, 10000, 'the loan comes round again next month');

  const context = await getFinancialContext(registration.body.user.id, today);
  assert.doesNotMatch(context, /Could not fetch/);
  assert.match(context, /set aside in savings and investments: ₱10,000/);
  assert.match(context, /Still to pay before .*₱10,600 \(Late ₱100 .*overdue; Power ₱500 .*; Loan ₱10,000\)/);

  const home = await homeModules({ call, userId: registration.body.user.id, category, expenses });

  // Another account sees none of it and cannot change it
  const otherName = `${name}_b`;
  const other = await request(app)
    .post('/api/auth/register')
    .send({ username: otherName, email: `${otherName}@example.com`, password: 'SmokeTest123!' });
  assert.equal(other.status, 201, JSON.stringify(other.body));
  const asOther = (method, path, body) => request(app)[method](`/api${path}`)
    .set({ Authorization: `Bearer ${other.body.token}`, 'X-Client-Date': today })
    .send(body);
  assert.equal((await asOther('get', '/transactions')).body.total, 0);
  for (const path of ['/savings', '/debts', '/bills']) {
    assert.equal((await asOther('get', path)).body.data.length, 0, path);
  }
  const empty = (await asOther('get', '/dashboard/summary')).body;
  assert.equal(empty.total_balance, 0);
  assert.equal(empty.health_score, null);
  assert.equal((await asOther('delete', `/transactions/${tx.id}`)).status, 404);
  assert.equal((await asOther('put', `/transactions/${tx.id}`, { amount: 1 })).status, 404);
  assert.equal((await asOther('delete', `/savings/${goal.id}`)).status, 404);
  assert.equal((await asOther('post', `/savings/${goal.id}/contribute`, { amount: 5 })).status, 404);
  assert.equal((await asOther('delete', `/debts/${debt.id}`)).status, 404);
  assert.equal((await asOther('delete', `/bills/${bill.id}`)).status, 404);

  // …including the home modules
  assert.equal((await asOther('get', '/groceries')).body.data.length, 0);
  assert.equal((await asOther('get', '/groceries/suggestions')).body.length, 0);
  assert.equal((await asOther('get', '/tasks')).body.length, 0);
  assert.equal((await asOther('get', '/tasks?scope=done')).body.length, 0);
  assert.equal((await asOther('get', '/dishes')).body.length, 0);
  assert.equal((await asOther('get', `/meals?from=${today}&to=${dayAfter(7)}`)).body.length, 0);
  assert.equal((await asOther('put', `/groceries/${home.groceryId}`, { is_checked: true })).status, 404);
  assert.equal((await asOther('delete', `/groceries/${home.groceryId}`)).status, 404);
  assert.equal((await asOther('post', '/groceries/finish', { log_expense: true })).status, 400);
  assert.equal((await asOther('put', `/tasks/${home.taskId}`, { status: 'done' })).status, 404);
  assert.equal((await asOther('delete', `/tasks/${home.taskId}`)).status, 404);
  assert.equal((await asOther('post', '/tasks', { title: 'x', parent_id: home.taskId })).status, 400);
  assert.equal((await asOther('put', `/dishes/${home.dishId}`, { name: 'Mine' })).status, 404);
  assert.equal((await asOther('delete', `/dishes/${home.dishId}`)).status, 404);
  assert.equal((await asOther('post', `/dishes/${home.dishId}/to-groceries`, {})).status, 404);
  assert.equal((await asOther('post', '/meals', { date: today, slot: 'lunch', dish_id: home.dishId })).status, 404);
  assert.equal((await asOther('put', `/meals/${home.mealId}`, { slot: 'dinner' })).status, 404);
  assert.equal((await asOther('delete', `/meals/${home.mealId}`)).status, 404);
  assert.deepEqual((await asOther('post', '/meals/shopping-list', { from: today, to: dayAfter(7) })).body, { added: 0, merged: 0 });
  // …and nothing of the first account changed
  assert.equal((await call('get', '/groceries')).data.find(i => i.id === home.groceryId).is_checked, false);
  assert.ok((await call('get', '/tasks')).some(t => t.id === home.taskId));
  assert.equal((await call('get', '/dishes')).find(d => d.id === home.dishId).name, 'Takeout');

  await pool.query('DELETE FROM users WHERE id = $1', [other.body.user.id]);

  // Chat history returns the newest messages
  for (let i = 0; i < 60; i++) {
    await pool.query(
      "INSERT INTO chat_messages (user_id, role, content, created_at) VALUES ($1, 'user', $2, NOW() + make_interval(secs => $3))",
      [registration.body.user.id, `message ${i}`, i],
    );
  }
  const history = await call('get', '/advisor/history');
  assert.equal(history.length, 50);
  assert.equal(history[0].content, 'message 10');
  assert.equal(history[49].content, 'message 59');
  // The Advisor answers only the accounts named in ADVISOR_EMAILS.
  delete process.env.ADVISOR_EMAILS;
  assert.equal((await call('get', '/advisor/status')).enabled, false);
  const asked = (await call('get', '/advisor/history')).length;
  await call('post', '/advisor/chat', { message: 'hello' }, 403);
  assert.equal((await call('get', '/advisor/history')).length, asked, 'a refused question is not saved');
  process.env.ADVISOR_EMAILS = (await call('get', '/account/export')).account.email;
  assert.equal((await call('get', '/advisor/status')).enabled, true);
  assert.match((await call('post', '/advisor/chat', { message: 'hello' })).content, /not configured/);
  delete process.env.ADVISOR_EMAILS;

  await accountSettings({ name, call, userId: registration.body.user.id, firstSession: headers });
  const leftovers = await pool.query(
    `SELECT (SELECT COUNT(*) FROM grocery_items WHERE user_id = $1)
          + (SELECT COUNT(*) FROM tasks WHERE user_id = $1)
          + (SELECT COUNT(*) FROM dishes WHERE user_id = $1)
          + (SELECT COUNT(*) FROM meal_plan_entries WHERE user_id = $1) AS n,
            (SELECT COUNT(*) FROM dish_ingredients i WHERE NOT EXISTS (SELECT 1 FROM dishes d WHERE d.id = i.dish_id)) AS orphans`,
    [registration.body.user.id],
  );
  assert.equal(Number(leftovers.rows[0].n), 0, 'deleting an account deletes its home data');
  assert.equal(Number(leftovers.rows[0].orphans), 0, 'ingredients go with their dish');
  console.log('✅ Database smoke test passed');
}

main()
  .catch(err => {
    console.error('❌ Database smoke test failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
