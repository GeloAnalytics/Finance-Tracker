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
  const budgets = await call('get', `/budgets?month=${month}&year=${year}`);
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

  // Overdue bills and debt payments lower the score
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  await call('post', '/bills', { item_type: 'bill', name: 'Late', amount: 100, due_date: yesterday }, 201);
  await call('post', '/debts', { name: 'Loan', total_amount: 90000, current_balance: 90000, minimum_payment: 10000 }, 201);
  const worse = await call('get', '/dashboard/summary');
  assert.deepEqual(worse.health_factors.map(f => f.points), [40, 15, 5, 15], JSON.stringify(worse.health_factors));

  const context = await getFinancialContext(registration.body.user.id, today);
  assert.doesNotMatch(context, /Could not fetch/);
  assert.match(context, /set aside in savings and investments: ₱10,000/);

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
  assert.match((await call('post', '/advisor/chat', { message: 'hello' })).content, /not configured/);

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
