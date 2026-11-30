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
process.env.JWT_SECRET = 'smoke-test-secret';
process.env.GEMINI_API_KEY = 'your_gemini_api_key_here'; // never call Gemini
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD_HASH;
delete process.env.VERCEL;

const request = require('supertest');
const { app } = require('../dist/app');
const pool = require('../dist/db/connection').default;
const { initializeDatabase } = require('../dist/db/init');

const today = new Date().toISOString().slice(0, 10);

async function main() {
  await initializeDatabase();
  await initializeDatabase(); // must be safe to repeat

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

  await pool.query('DELETE FROM users WHERE id = $1', [registration.body.user.id]);
  console.log('✅ Database smoke test passed');
}

main()
  .catch(err => {
    console.error('❌ Database smoke test failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
