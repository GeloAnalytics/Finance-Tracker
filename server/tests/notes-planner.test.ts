import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/connection', () => ({
  default: { query, connect: vi.fn() },
}));

import express from 'express';
import { app } from '../src/app';
import noteRoutes from '../src/modules/notes/routes';

const auth = () => ({
  Authorization: `Bearer ${jwt.sign({ sub: 7, username: 'u', role: 'user' }, 'test-secret-for-vitest')}`,
});
const calls = () => query.mock.calls.map(([sql, params]) => [String(sql).replace(/\s+/g, ' ').trim(), params] as const);
const upload = (body: Buffer, name = 'receipt.pdf', type = 'application/pdf') =>
  request(app).post('/api/notes/3/attachments').set(auth())
    .set('Content-Type', 'application/octet-stream')
    .set('X-File-Name', encodeURIComponent(name))
    .set('X-File-Type', encodeURIComponent(type))
    .send(body);
const usage = (values: { owned?: boolean; files?: number; bytes?: number } = {}) =>
  query.mockResolvedValueOnce({ rows: [{ owned: true, files: '0', bytes: '0', ...values }] });

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
});

it.each(['/api/notes', '/api/planner'])('%s needs a signed-in account', async (path) => {
  expect((await request(app).get(path)).status).toBe(401);
  expect(query).not.toHaveBeenCalled();
});

describe('notes', () => {
  it('lists only this account’s notes, each with its files', async () => {
    query
      .mockResolvedValueOnce({ rows: [{ id: 3, title: 'Trip' }, { id: 4, title: 'Other' }] })
      .mockResolvedValueOnce({ rows: [{ id: 9, note_id: 3, name: 'map.png' }] });
    const res = await request(app).get('/api/notes').set(auth());
    expect(res.body.map((note: any) => note.attachments.length)).toEqual([1, 0]);
    for (const [sql, params] of calls()) {
      expect(sql).toContain('user_id = $1');
      expect((params as unknown[])[0]).toBe(7);
    }
  });

  it('searches for % and _ as ordinary characters', async () => {
    await request(app).get('/api/notes').query({ q: '50%_off' }).set(auth());
    expect(calls()[0][1]).toEqual([7, '%50\\%\\_off%']);
  });

  it('saves a note and refuses one that is too long', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 1, title: 'Hi' }] });
    const res = await request(app).post('/api/notes').set(auth()).send({ title: ' Hi ', body: 'https://example.com' });
    expect(res.status).toBe(201);
    expect(calls()[0][1]).toEqual([7, 'Hi', 'https://example.com', false]);
    const long = await request(app).post('/api/notes').set(auth()).send({ body: 'x'.repeat(20001) });
    expect(long.status).toBe(400);
  });

  it('does not move a note up the list just for pinning it', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 3 }] });
    await request(app).put('/api/notes/3').set(auth()).send({ pinned: true });
    expect(calls()[0][0]).not.toContain('updated_at');
  });

  it('stores a file as sent, with a safe name', async () => {
    usage();
    query.mockResolvedValueOnce({ rows: [{ id: 9, name: 'x' }] });
    const file = Buffer.from([0, 1, 2, 255, 128]);
    const res = await upload(file, '../Résumé 2027.pdf');
    expect(res.status).toBe(201);
    const [sql, params] = calls()[1];
    expect(sql).toContain('INSERT INTO note_attachments');
    expect((params as unknown[]).slice(0, 5)).toEqual(['3', 7, '..Résumé 2027.pdf', 'application/pdf', 5]);
    expect(Buffer.compare((params as unknown[])[5] as Buffer, file)).toBe(0);
  });

  it('keeps only a well-formed file type', async () => {
    usage();
    query.mockResolvedValueOnce({ rows: [{ id: 9 }] });
    await upload(Buffer.from('x'), 'a', 'text/html; charset=x');
    expect((calls()[1][1] as unknown[])[3]).toBe('application/octet-stream');
  });

  it('refuses a file that is too big, empty, or one too many', async () => {
    const big = await upload(Buffer.alloc(3 * 1024 * 1024 + 1));
    expect(big.status).toBe(413);
    expect(big.body.error).toMatch(/3 MB/);
    expect((await upload(Buffer.alloc(0))).status).toBe(400);
    expect(query).not.toHaveBeenCalled();

    usage({ files: 12 });
    expect((await upload(Buffer.from('x'))).status).toBe(400);
    usage({ bytes: 50 * 1024 * 1024 });
    expect((await upload(Buffer.from('x'))).body.error).toMatch(/50 MB/);
    expect(calls().some(([sql]) => sql.includes('INSERT'))).toBe(false);
  });

  it('takes a file the host has already read, as Vercel does', async () => {
    const host = express();
    host.use((req, _res, next) => {
      const parts: Buffer[] = [];
      req.on('data', (part) => parts.push(part));
      req.on('end', () => {
        req.body = Buffer.concat(parts);
        (req as any).user = { id: 7 };
        next();
      });
    });
    host.use('/api/notes', noteRoutes);
    const send = (body: Buffer) => request(host).post('/api/notes/3/attachments')
      .set('Content-Type', 'application/octet-stream').set('X-File-Name', 'a.bin').send(body);

    usage();
    query.mockResolvedValueOnce({ rows: [{ id: 9 }] });
    expect((await send(Buffer.from([1, 2, 3]))).status).toBe(201);
    expect((calls()[1][1] as unknown[])[4]).toBe(3);
    expect((await send(Buffer.alloc(3 * 1024 * 1024 + 1))).status).toBe(413);
  });

  it('will not add a file to someone else’s note', async () => {
    usage({ owned: false });
    expect((await upload(Buffer.from('x'))).status).toBe(404);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('hands a file back as a download, never as a page', async () => {
    query.mockResolvedValueOnce({ rows: [{ name: 'page.html', data: Buffer.from('<script>1</script>') }] });
    const res = await request(app).get('/api/notes/3/attachments/9').set(auth());
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(calls()[0][1]).toEqual(['9', '3', 7]);
  });
});

describe('planning on the budget page', () => {
  it('plans the period holding the day asked for, for this account only', async () => {
    const res = await request(app).get('/api/planner').query({ date: '2027-01-20' }).set(auth()).set('X-Client-Date', '2026-12-13');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ month: '2027-01', slot: 1, items: [], lines: [] });
    expect(res.body.periods).toMatchObject([{ start: '2027-01-01', end: '2027-01-31', income: 0, bills: 0, everyday: 0, left: 0 }]);
    for (const [sql, params] of calls()) {
      expect(sql).toMatch(/user_id = \$1|FROM users WHERE id = \$1/);
      expect((params as unknown[])[0]).toBe(7);
    }
  });

  it('falls back to today for a date it cannot read', async () => {
    const res = await request(app).get('/api/planner').query({ date: 'soon' }).set(auth()).set('X-Client-Date', '2026-12-13');
    expect(res.body.month).toBe('2026-12');
  });

  it('checks expected income before saving it', async () => {
    const post = (body: object) => request(app).post('/api/planner/items').set(auth()).send(body);
    expect((await post({ month: '2027-13', name: 'x', amount: 1 })).status).toBe(400);
    expect((await post({ month: '2027-01', amount: 1 })).status).toBe(400);
    expect((await post({ month: '2027-01', name: 'x', amount: 0 })).status).toBe(400);
    expect((await post({ month: '2027-01', name: 'x', amount: 1, pay_slot: 9 })).status).toBe(400);
    expect((await request(app).post('/api/planner/fill').set(auth()).send({ date: 'soon' })).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('leaves a bill out of one month and puts it back', async () => {
    const put = (excluded: boolean) => request(app).put('/api/planner/excluded').set(auth())
      .send({ month: '2027-01', source: 'bill', ref_id: 4, excluded });
    await put(true);
    await put(false);
    expect(calls()[0][0]).toContain('INSERT INTO plan_exclusions');
    expect(calls()[1][0]).toContain('DELETE FROM plan_exclusions');
    expect(calls()[1][1]).toEqual([7, '2027-01', 'bill', 4]);
  });
});
