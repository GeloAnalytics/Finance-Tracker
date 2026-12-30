import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/connection', () => ({ default: { query } }));

import { app } from '../src/app';
import { framesOf, reportError, resetReportLimits } from '../src/utils/error-report';

// A stand-in for Sentry that keeps exactly what arrives over the network.
const received: { url: string; auth: string; raw: string }[] = [];
const sentry = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    received.push({ url: req.url!, auth: String(req.headers['x-sentry-auth']), raw });
    res.end('{}');
  });
});
const eventOf = (raw: string) => JSON.parse(raw.split('\n')[2]);
const arrived = (count = 1) => vi.waitFor(() => expect(received).toHaveLength(count));
const session = () => `Bearer ${jwt.sign({ sub: 7, role: 'user' }, 'test-secret-for-vitest', { expiresIn: '1h' })}`;

beforeAll(async () => {
  await new Promise<void>(done => sentry.listen(0, '127.0.0.1', done));
});
afterAll(() => { sentry.close(); });
beforeEach(() => {
  received.length = 0;
  resetReportLimits();
  query.mockReset().mockResolvedValue({ rows: [] });
  process.env.SENTRY_DSN = `http://publickey@127.0.0.1:${(sentry.address() as AddressInfo).port}/42`;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.SENTRY_DSN;
  vi.restoreAllMocks();
});

describe('server error reports', () => {
  it('reports a failed save without what was typed or who typed it', async () => {
    const failure = Object.assign(new Error('invalid input syntax for type numeric: "Maria 98765"'), { name: 'error', code: '22P02' });
    query.mockImplementation(async (sql: string) => {
      if (/FROM users/.test(sql)) return { rows: [{ id: 7, role: 'user', username: 'gelo-test', email: 'secret@example.com' }] };
      throw failure;
    });
    const res = await request(app).get('/api/bills?status=pending').set('Authorization', session());
    expect(res.status).toBe(500);
    await arrived();

    const { url, auth, raw } = received[0];
    expect(url).toBe('/api/42/envelope/');
    expect(auth).toContain('sentry_key=publickey');
    expect(raw).not.toMatch(/Maria|98765|gelo-test|secret@example|pending|127\.0\.0\.1/);
    const event = eventOf(raw);
    expect(Object.keys(event).sort()).toEqual(['environment', 'event_id', 'exception', 'level', 'platform', 'tags', 'timestamp']);
    expect(event.tags).toEqual({ source: 'server', code: '22P02' });
    expect(event.exception.values[0]).toMatchObject({ type: 'DatabaseError', value: 'Error fetching bills & to-buy items' });
  });

  it('does not read a message that looks like code as code', () => {
    const error = new Error('x\n    at Maria (owes/5000.js:1:1)');
    expect(JSON.stringify(framesOf(error))).not.toMatch(/Maria|5000/);
    expect(framesOf(error).at(-1)!.filename).toMatch(/error-report\.test\.ts$/);
  });

  it('sends nothing without a DSN, or with a broken one', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    delete process.env.SENTRY_DSN;
    reportError('A', new Error('x'));
    process.env.SENTRY_DSN = 'not a url';
    reportError('A', new Error('x'));
    expect(fetch).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('sends a repeated error once a minute and at most 30 an hour', () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const same = new Error('x');
    reportError('A', same);
    reportError('A', same);
    expect(fetch).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 50; i++) reportError(`B${i}`, same);
    expect(fetch).toHaveBeenCalledTimes(30);
  });

  it('keeps a Vercel function awake until the report is out', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const waitUntil = vi.fn();
    const key = Symbol.for('@vercel/request-context');
    (globalThis as any)[key] = { get: () => ({ waitUntil }) };
    try {
      reportError('A', new Error('x'));
      expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
    } finally {
      delete (globalThis as any)[key];
    }
  });
});

describe('POST /api/client-errors', () => {
  const frames = [{ function: 'openWallet', filename: '/assets/wallets-Ab1.js', lineno: 1, colno: 2 }];

  it('passes on only the known fields', async () => {
    const res = await request(app).post('/api/client-errors').send({ type: 'TypeError', page: 'wallets', frames, message: 'Maria owes 5000' });
    expect(res.status).toBe(204);
    await arrived();
    expect(received[0].raw).not.toMatch(/Maria|5000/);
    expect(eventOf(received[0].raw)).toMatchObject({ platform: 'javascript', tags: { source: 'browser', page: 'wallets' } });
  });

  it('refuses other shapes, and too many reports', async () => {
    expect((await request(app).post('/api/client-errors').send({ type: 'Maria owes 5000', frames })).status).toBe(400);
    let status = 0;
    for (let i = 0; i < 10; i++) status = (await request(app).post('/api/client-errors').send({})).status;
    expect(status).toBe(429);
    expect(received).toHaveLength(0);
  });
});
