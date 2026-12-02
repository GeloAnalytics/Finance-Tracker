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
import { guessAisle, addToGroceryList } from '../src/services/grocery';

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
  it('tops up a matching open item and inserts the rest', async () => {
    const db = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('SELECT id FROM grocery_items')) {
          return { rows: params?.[1] === 'Onion' ? [{ id: 11 }] : [] };
        }
        return { rows: [] };
      }),
    };
    const outcome = await addToGroceryList(db, 7, [
      { name: 'Onion', quantity: 2, unit: null },
      { name: 'onion', quantity: 1, unit: null }, // same ingredient in a second dish
      { name: 'Soy sauce', quantity: 0.5, unit: 'cup' },
      { name: 'Salt', quantity: null },
    ]);
    expect(outcome).toEqual({ added: 2, merged: 1 });
    const update = db.query.mock.calls.find(([sql]) => sql.startsWith('UPDATE grocery_items'))!;
    expect(update[1]).toEqual([3, 11, 7]);
    const inserts = db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO grocery_items'));
    expect(inserts.map(([, params]) => (params as unknown[])[1])).toEqual(['Soy sauce', 'Salt']);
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

  it('clears the completion time when a task is reopened', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1, status: 'todo' }] });
    await request(app).put('/api/tasks/1').set(auth()).send({ status: 'todo' });
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain('completed_at = NULL');
    expect(sql).not.toContain('closed AS');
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
    expect(insert[1][2]).toBe(3);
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
    expect(insert[1][2]).toBe(2); // the same dish planned twice needs twice as much
  });

  it('reports nothing to add when no planned dish has ingredients', async () => {
    const res = await request(app).post('/api/meals/shopping-list').set(auth()).send({ from: '2026-12-01', to: '2026-12-07' });
    expect(res.body).toEqual({ added: 0, merged: 0 });
  });
});
