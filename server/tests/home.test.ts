import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const { query, clientQuery, release } = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
}));
vi.mock('../src/db/connection', () => ({
  default: { query, connect: vi.fn(async () => ({ query: clientQuery, release })) },
}));

import { app } from '../src/app';
import { guessAisle, addToGroceryList } from '../src/modules/groceries/service';

const auth = () => ({
  Authorization: `Bearer ${jwt.sign({ sub: 7, username: 'u', role: 'user' }, 'test-secret-for-vitest')}`,
});
const clientSql = () => clientQuery.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' ').trim());

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
  clientQuery.mockReset().mockResolvedValue({ rows: [] });
  release.mockReset();
});

describe('home modules need a signed-in account', () => {
  it.each(['/api/groceries', '/api/tasks', '/api/dishes', '/api/meals?from=2026-12-01&to=2026-12-07'])(
    'rejects %s without a session',
    async (path) => {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
      expect(query).not.toHaveBeenCalled();
    },
  );
});

describe('grocery aisles', () => {
  it('guesses an aisle from the item name', () => {
    expect(guessAisle('Fresh Milk')).toBe('dairy');
    expect(guessAisle('Chicken thighs')).toBe('meat');
    expect(guessAisle('Jasmine rice')).toBe('pantry');
    expect(guessAisle('Frozen peas')).toBe('frozen');
    expect(guessAisle('Dishwashing liquid')).toBe('household');
    expect(guessAisle('Something unusual')).toBe('other');
  });
});

describe('grocery list', () => {
  it('lists only the signed-in account’s open items and totals the estimate', async () => {
    query.mockResolvedValueOnce({
      rows: [
        { id: 1, name: 'Milk', quantity: 2, unit: 'L', price: 150, aisle: 'dairy', is_checked: false },
        { id: 2, name: 'Rice', quantity: 1, unit: 'sack', price: 900, aisle: 'pantry', is_checked: true },
      ],
    });
    const res = await request(app).get('/api/groceries').set(auth());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ estimated_total: 1050, checked_total: 900, remaining_count: 1 });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('user_id = $1');
    expect(sql).toContain('archived_at IS NULL');
    expect(params).toEqual([7]);
  });

  it('adds an item, guessing its aisle when none is given', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 5, name: 'Eggs', aisle: 'dairy' }] });
    const res = await request(app).post('/api/groceries').set(auth()).send({ name: 'Eggs', quantity: 12, unit: 'pcs' });
    expect(res.status).toBe(201);
    const params = query.mock.calls[0][1];
    expect(params).toEqual([7, 'Eggs', 12, 'pcs', 0, 'dairy', null]);
  });

  it('rejects an empty name and a bad aisle', async () => {
    expect((await request(app).post('/api/groceries').set(auth()).send({ name: '  ' })).status).toBe(400);
    expect((await request(app).post('/api/groceries').set(auth()).send({ name: 'Eggs', aisle: 'moon' })).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('checks an item off, scoped to the account', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 3, is_checked: true }] });
    const res = await request(app).put('/api/groceries/3').set(auth()).send({ is_checked: true });
    expect(res.status).toBe(200);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('is_checked =');
    expect(params).toEqual([true, '3', 7]);
  });

  it('returns 404 for an item that is not the account’s', async () => {
    const res = await request(app).put('/api/groceries/99').set(auth()).send({ price: 10 });
    expect(res.status).toBe(404);
  });

  it('refuses to finish shopping with nothing checked', async () => {
    const res = await request(app).post('/api/groceries/finish').set(auth()).send({ log_expense: true });
    expect(res.status).toBe(400);
    expect(clientSql()).toContain('ROLLBACK');
    expect(release).toHaveBeenCalled();
  });

  it('finishes a trip and records one Groceries expense in the same transaction', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE grocery_items')) return { rows: [{ price: 100 }, { price: 250 }] };
      if (sql.includes('FROM categories')) return { rows: [{ id: 7 }] };
      if (sql.includes('INSERT INTO transactions')) return { rows: [{ id: 40, amount: 320 }] };
      return { rows: [] };
    });
    const res = await request(app)
      .post('/api/groceries/finish')
      .set(auth())
      .set('X-Client-Date', new Date().toISOString().slice(0, 10))
      .send({ log_expense: true, amount: 320 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ archived: 2, transaction: { id: 40 } });
    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO transactions'))!;
    expect(insert[1].slice(0, 3)).toEqual([7, 320, 7]);
    expect(clientSql().at(-1)).toBe('COMMIT');
  });

  it('drops old trip history for the account when a trip finishes', async () => {
    clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('UPDATE grocery_items') ? { rows: [{ price: 10 }] } : { rows: [] });
    await request(app).post('/api/groceries/finish').set(auth()).send({});
    const prune = clientQuery.mock.calls.find(([sql]) => String(sql).includes('DELETE FROM grocery_items'))!;
    expect(String(prune[0])).toContain('archived_at IS NOT NULL');
    expect(prune[1]).toEqual([7]);
  });

  it('keeps the list without an expense when not asked to log one', async () => {
    clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('UPDATE grocery_items') ? { rows: [{ price: 100 }] } : { rows: [] });
    const res = await request(app).post('/api/groceries/finish').set(auth()).send({});
    expect(res.status).toBe(200);
    expect(res.body.transaction).toBeNull();
    expect(clientSql().some(sql => sql.includes('INSERT INTO transactions'))).toBe(false);
  });
});

describe('adding ingredients to the grocery list', () => {
  // A fake database holding the open list; records every statement.
  const fakeDb = (open: { id: number; name: string; unit: string | null }[]) => ({
    query: vi.fn(async (sql: string, _params?: unknown[]) =>
      sql.includes('SELECT id, name, unit FROM grocery_items') ? { rows: open } : { rows: [] }),
  });
  const statement = (db: ReturnType<typeof fakeDb>, text: string) =>
    db.query.mock.calls.find(([sql]) => sql.includes(text));

  it('tops up a matching open item and inserts the rest, in three statements after the lock', async () => {
    const db = fakeDb([{ id: 11, name: 'Onion', unit: null }, { id: 12, name: 'Rice', unit: 'kg' }]);
    const outcome = await addToGroceryList(db, 7, [
      { name: 'Onion', quantity: 2, unit: null },
      { name: 'onion', quantity: 1, unit: null }, // same ingredient in a second dish
      { name: 'Soy sauce', quantity: 0.5, unit: 'cup' },
      { name: 'Salt', quantity: null },
      { name: 'rice', quantity: 1, unit: 'g' }, // a different unit is a different line
    ]);
    expect(outcome).toEqual({ added: 3, merged: 1 });
    expect(db.query).toHaveBeenCalledTimes(4);
    expect(db.query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    expect(db.query.mock.calls[0][1]).toEqual([7, expect.any(Number)]);
    expect(statement(db, 'UPDATE grocery_items')![1]).toEqual([[11], [3], 7]);
    expect(statement(db, 'INSERT INTO grocery_items')![1]).toEqual([
      7, ['Soy sauce', 'Salt', 'rice'], [0.5, 1, 1], ['cup', null, 'g'], ['pantry', 'pantry', 'pantry'],
    ]);
  });

  it('matches names and units whatever their case or spacing', async () => {
    const db = fakeDb([{ id: 5, name: 'Fresh Milk', unit: 'L' }]);
    expect(await addToGroceryList(db, 7, [{ name: '  fresh milk ', quantity: 1, unit: ' l ' }])).toEqual({ added: 0, merged: 1 });
    expect(statement(db, 'INSERT')).toBeUndefined();
  });

  it('never stores an amount below 0.01 or above the maximum', async () => {
    const db = fakeDb([]);
    await addToGroceryList(db, 7, [
      { name: 'Pepper', quantity: 0.0025, unit: 'tsp' },
      { name: 'Water', quantity: 250000, unit: 'L' },
    ]);
    expect(statement(db, 'INSERT')![1][2]).toEqual([0.01, 100000]);
  });

  it('does not top up an item when the amount rounds to nothing, but still counts it as merged', async () => {
    const db = fakeDb([{ id: 9, name: 'Pepper', unit: 'tsp' }]);
    expect(await addToGroceryList(db, 7, [{ name: 'Pepper', quantity: 0.001, unit: 'tsp' }])).toEqual({ added: 0, merged: 1 });
    expect(statement(db, 'UPDATE')).toBeUndefined();
  });

  it('caps a topped-up amount in SQL so repeated adds cannot overflow the column', async () => {
    const db = fakeDb([{ id: 9, name: 'Rice', unit: 'kg' }]);
    await addToGroceryList(db, 7, [{ name: 'Rice', quantity: 5, unit: 'kg' }]);
    expect(statement(db, 'UPDATE')![0]).toContain('LEAST(g.quantity + t.quantity, 100000)');
  });

  it('does nothing at all for an empty batch', async () => {
    const db = fakeDb([]);
    expect(await addToGroceryList(db, 7, [{ name: '   ' }])).toEqual({ added: 0, merged: 0 });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('row ids in the path', () => {
  it.each([
    ['put', '/api/groceries/abc'],
    ['delete', '/api/groceries/0'],
    ['put', '/api/tasks/1.5'],
    ['delete', '/api/tasks/-3'],
    ['put', '/api/dishes/99999999999'],
    ['post', '/api/dishes/2147483648/to-groceries'],
    ['delete', '/api/meals/1e3'],
  ])('%s %s is a 400 that never reaches the database', async (method, path) => {
    const res = await (request(app) as any)[method](path).set(auth()).send({ name: 'x', status: 'done', slot: 'lunch' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid id');
    expect(query).not.toHaveBeenCalled();
    expect(clientQuery).not.toHaveBeenCalled();
  });

  it('accepts the largest id PostgreSQL can store', async () => {
    const res = await request(app).delete('/api/meals/2147483647').set(auth());
    expect(res.status).toBe(404);
    expect(query.mock.calls[0][1]).toEqual(['2147483647', 7]);
  });
});

describe('tasks', () => {
  it('nests subtasks under their task', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ id: 1, title: 'Move house', parent_id: null, priority: 'high' }] })
      .mockResolvedValueOnce({ rows: [{ id: 2, title: 'Book movers', parent_id: 1 }, { id: 3, title: 'Pack', parent_id: 1 }] });
    const res = await request(app).get('/api/tasks').set(auth());
    expect(res.status).toBe(200);
    expect(res.body[0].subtasks.map((t: { id: number }) => t.id)).toEqual([2, 3]);
    expect(query.mock.calls[1][1]).toEqual([7, [1]]);
  });

  it('only lets a subtask hang off one of the account’s own top-level tasks', async () => {
    const res = await request(app).post('/api/tasks').set(auth()).send({ title: 'Pack boxes', parent_id: 99 });
    expect(res.status).toBe(400);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('parent_id IS NULL');
    expect(query.mock.calls[0][1]).toEqual([99, 7]);
  });

  it('creates a task with a default priority', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 4, title: 'Call dentist', priority: 'medium' }] });
    const res = await request(app).post('/api/tasks').set(auth()).send({ title: 'Call dentist' });
    expect(res.status).toBe(201);
    expect(query.mock.calls[0][1]).toEqual([7, null, 'Call dentist', null, 'medium', null]);
  });

  it('adding a step reopens its finished task in the same statement', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 5, parent_id: 1, title: 'Pack' }] });
    const res = await request(app).post('/api/tasks').set(auth()).send({ title: 'Pack', parent_id: 1 });
    expect(res.status).toBe(201);
    const sql = String(query.mock.calls[1][0]);
    expect(sql).toContain('INSERT INTO tasks');
    expect(sql).toMatch(/reopened AS \(\s*UPDATE tasks SET status = 'todo'/);
    expect(query.mock.calls[1][1].slice(0, 2)).toEqual([7, 1]);
  });

  it('rejects an unknown priority', async () => {
    const res = await request(app).post('/api/tasks').set(auth()).send({ title: 'x', priority: 'asap' });
    expect(res.status).toBe(400);
  });

  it('finishing a task also finishes its subtasks in one statement', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1, status: 'done' }] });
    const res = await request(app).put('/api/tasks/1').set(auth()).send({ status: 'done' });
    expect(res.status).toBe(200);
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain('completed_at = NOW()');
    expect(sql).toContain('parent_id IN (SELECT id FROM updated)');
  });

  it('clears the completion time when a task is reopened, and reopens a finished parent', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1, status: 'todo' }] });
    await request(app).put('/api/tasks/1').set(auth()).send({ status: 'todo' });
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain('completed_at = NULL');
    expect(sql).not.toContain('closed AS');
    expect(sql).toContain('reopened AS');
    expect(sql).toContain('SELECT parent_id FROM updated');
  });

  it('touches no other task when the status does not change', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    await request(app).put('/api/tasks/1').set(auth()).send({ title: 'Renamed' });
    const sql = String(query.mock.calls[0][0]);
    expect(sql).not.toContain('closed AS');
    expect(sql).not.toContain('reopened AS');
    expect(sql).not.toContain('completed_at');
  });

  it('rejects an empty update', async () => {
    expect((await request(app).put('/api/tasks/1').set(auth()).send({})).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('cookbook', () => {
  it('saves a dish and its ingredients in one transaction', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO dishes')) return { rows: [{ id: 21 }] };
      if (sql.includes('FROM dishes d')) return { rows: [{ id: 21, name: 'Adobo', ingredients: [] }] };
      return { rows: [] };
    });
    const res = await request(app).post('/api/dishes').set(auth()).send({
      name: 'Adobo',
      meal_types: ['lunch', 'dinner'],
      servings: 4,
      ingredients: [{ name: 'Chicken', quantity: 1, unit: 'kg' }, { name: 'Soy sauce' }],
    });
    expect(res.status).toBe(201);
    const statements = clientSql();
    expect(statements[0]).toBe('BEGIN');
    expect(statements.at(-1)).toBe('COMMIT');
    const ingredientInsert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO dish_ingredients'))!;
    expect(ingredientInsert[1]).toEqual([21, ['Chicken', 'Soy sauce'], [1, null], ['kg', null], [0, 1]]);
  });

  it('rejects a meal type that does not exist', async () => {
    const res = await request(app).post('/api/dishes').set(auth()).send({ name: 'Adobo', meal_types: ['brunch'] });
    expect(res.status).toBe(400);
  });

  it('returns 404 and rolls back when editing someone else’s dish', async () => {
    const res = await request(app).put('/api/dishes/5').set(auth()).send({ name: 'Mine now' });
    expect(res.status).toBe(404);
    expect(clientSql()).toContain('ROLLBACK');
    expect(release).toHaveBeenCalled();
  });

  it('replaces ingredients only when a list is sent', async () => {
    clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('UPDATE dishes') ? { rows: [{ id: 5 }] } : { rows: [{ id: 5 }] });
    await request(app).put('/api/dishes/5').set(auth()).send({ is_favorite: true });
    expect(clientSql().some(sql => sql.startsWith('DELETE FROM dish_ingredients'))).toBe(false);
    clientQuery.mockClear();
    await request(app).put('/api/dishes/5').set(auth()).send({ ingredients: [{ name: 'Garlic' }] });
    expect(clientSql().some(sql => sql.startsWith('DELETE FROM dish_ingredients'))).toBe(true);
  });

  it('scales a dish’s ingredients to the servings asked for', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ servings: 2 }] })
      .mockResolvedValueOnce({ rows: [{ name: 'Rice', quantity: 1, unit: 'cup' }] });
    const res = await request(app).post('/api/dishes/3/to-groceries').set(auth()).send({ servings: 6 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ added: 1, merged: 0 });
    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO grocery_items'))!;
    expect(insert[1][2]).toEqual([3]);
    expect(clientSql()[0]).toBe('BEGIN');
    expect(clientSql().at(-1)).toBe('COMMIT');
  });

  it('drops repeated meal types and refuses a quantity that would round to zero', async () => {
    clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('INSERT INTO dishes') ? { rows: [{ id: 1 }] } : { rows: [{ id: 1 }] });
    await request(app).post('/api/dishes').set(auth()).send({ name: 'Adobo', meal_types: ['lunch', 'dinner', 'lunch'] });
    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO dishes'))!;
    expect(insert[1][3]).toEqual(['lunch', 'dinner']);

    clientQuery.mockClear();
    const tiny = await request(app).post('/api/dishes').set(auth()).send({ name: 'X', ingredients: [{ name: 'Y', quantity: 0.004 }] });
    expect(tiny.status).toBe(400);
    expect(clientQuery).not.toHaveBeenCalled();
  });

  it('rolls back and releases the connection when the database fails mid-save', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO dishes')) return { rows: [{ id: 1 }] };
      if (sql.includes('INSERT INTO dish_ingredients')) throw new Error('disk full');
      return { rows: [] };
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request(app).post('/api/dishes').set(auth()).send({ name: 'Adobo', ingredients: [{ name: 'Garlic' }] });
    error.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to create dish');
    expect(clientSql()).toContain('ROLLBACK');
    expect(clientSql()).not.toContain('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('grocery quantities', () => {
  it.each([0, 0.004, -1, 100001, 'abc'])('rejects a quantity of %s', async (value) => {
    const res = await request(app).post('/api/groceries').set(auth()).send({ name: 'Rice', quantity: value });
    expect(res.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('accepts the smallest quantity the column can hold', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    expect((await request(app).post('/api/groceries').set(auth()).send({ name: 'Saffron', quantity: 0.01 })).status).toBe(201);
  });

  it('rejects a negative amount when finishing a trip', async () => {
    const res = await request(app).post('/api/groceries/finish').set(auth()).send({ log_expense: true, amount: -1 });
    expect(res.status).toBe(400);
    expect(clientQuery).not.toHaveBeenCalled();
  });
});

describe('meal plan', () => {
  it('needs a valid date range of at most 62 days', async () => {
    expect((await request(app).get('/api/meals').set(auth())).status).toBe(400);
    expect((await request(app).get('/api/meals?from=2026-12-07&to=2026-12-01').set(auth())).status).toBe(400);
    expect((await request(app).get('/api/meals?from=2026-01-01&to=2026-12-31').set(auth())).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('lists a week of entries for the account', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1, date: '2026-12-01', slot: 'dinner', title: 'Adobo' }] });
    const res = await request(app).get('/api/meals?from=2026-12-01&to=2026-12-07').set(auth());
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][1]).toEqual([7, '2026-12-01', '2026-12-07']);
  });

  it('plans a free-text meal without a dish', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ id: 9 }] })
      .mockResolvedValueOnce({ rows: [{ id: 9, title: 'Leftovers', slot: 'lunch' }] });
    const res = await request(app).post('/api/meals').set(auth()).send({ date: '2026-12-02', slot: 'lunch', title: 'Leftovers' });
    expect(res.status).toBe(201);
    expect(query.mock.calls[0][1]).toEqual([7, '2026-12-02', 'lunch', null, 'Leftovers']);
  });

  it('needs a dish or a name', async () => {
    const res = await request(app).post('/api/meals').set(auth()).send({ date: '2026-12-02', slot: 'lunch' });
    expect(res.status).toBe(400);
  });

  it('will not plan a dish that is not the account’s', async () => {
    const res = await request(app).post('/api/meals').set(auth()).send({ date: '2026-12-02', slot: 'dinner', dish_id: 77 });
    expect(res.status).toBe(404);
    expect(query.mock.calls[0][1]).toEqual([77, 7]);
  });

  it('adds a week’s ingredients to the grocery list', async () => {
    query.mockResolvedValueOnce({
      rows: [{ name: 'Chicken', quantity: 1, unit: 'kg' }, { name: 'Chicken', quantity: 1, unit: 'kg' }],
    });
    const res = await request(app).post('/api/meals/shopping-list').set(auth()).send({ from: '2026-12-01', to: '2026-12-07' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ added: 1, merged: 0 });
    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO grocery_items'))!;
    expect(insert[1][2]).toEqual([2]); // the same dish planned twice needs twice as much
  });

  it('changing a meal needs a dish or a name to change it to', async () => {
    expect((await request(app).put('/api/meals/3').set(auth()).send({ dish_id: null })).status).toBe(400);
    expect((await request(app).put('/api/meals/3').set(auth()).send({ title: null })).status).toBe(400);
    expect((await request(app).put('/api/meals/3').set(auth()).send({ dish_id: null, title: '  ' })).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('moves a meal without touching what it is', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 3 }] }).mockResolvedValueOnce({ rows: [{ id: 3, slot: 'lunch' }] });
    const res = await request(app).put('/api/meals/3').set(auth()).send({ slot: 'lunch' });
    expect(res.status).toBe(200);
    expect(String(query.mock.calls[0][0])).not.toContain('dish_id =');
    expect(query.mock.calls[0][1]).toEqual(['lunch', '3', 7]);
  });

  it('swapping to a dish that is not the account’s is a 404', async () => {
    const res = await request(app).put('/api/meals/3').set(auth()).send({ dish_id: 77 });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Dish not found');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('reports nothing to add when no planned dish has ingredients', async () => {
    const res = await request(app).post('/api/meals/shopping-list').set(auth()).send({ from: '2026-12-01', to: '2026-12-07' });
    expect(res.body).toEqual({ added: 0, merged: 0 });
  });
});
