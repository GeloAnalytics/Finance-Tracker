import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/connection', async () => {
  await vi.importActual('../src/db/connection');
  return { default: { query } };
});

import { app } from '../src/app';

const SECRET = 'test-secret-for-vitest';
const sql = () => query.mock.calls.map(([text]) => String(text));

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
});

describe('sessions', () => {
  it('signs each session with HS256 and its own id', async () => {
    const a = await request(app).post('/api/auth/login').send({ password: 'test-password' });
    const b = await request(app).post('/api/auth/login').send({ password: 'test-password' });
    const decoded = jwt.decode(a.body.token, { complete: true })!;
    expect(decoded.header.alg).toBe('HS256');
    expect((decoded.payload as jwt.JwtPayload).jti).toMatch(/^[0-9a-f-]{36}$/);
    expect((jwt.decode(b.body.token) as jwt.JwtPayload).jti).not.toBe((decoded.payload as jwt.JwtPayload).jti);
  });

  it('refuses a token signed with another algorithm', async () => {
    const token = jwt.sign({ sub: 1, role: 'user' }, SECRET, { algorithm: 'HS512' });
    const res = await request(app).get('/api/transactions').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('records the session id on logout so the token stops working everywhere', async () => {
    const token = jwt.sign({ sub: 2, role: 'user' }, SECRET, { jwtid: 'session-1', expiresIn: '1h' });
    const res = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const insert = query.mock.calls.find(([text]) => /INSERT INTO revoked_tokens/.test(String(text)));
    expect(insert?.[1]).toEqual(['session-1', (jwt.decode(token) as jwt.JwtPayload).exp]);
    expect(sql().some(text => /DELETE FROM revoked_tokens WHERE expires_at < NOW\(\)/.test(text))).toBe(true);
  });

  it('says so when a logout could not be recorded', async () => {
    query.mockRejectedValueOnce(new Error('database down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const token = jwt.sign({ sub: 2 }, SECRET, { jwtid: 'session-2', expiresIn: '1h' });
      const res = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(503);
      expect(res.headers['set-cookie']?.[0]).toMatch(/fw_token=;/);
    } finally {
      error.mockRestore();
    }
  });

  it('logs out without a session, or with an expired one, without touching the database', async () => {
    const expired = jwt.sign({ sub: 2, exp: Math.floor(Date.now() / 1000) - 60 }, SECRET, { jwtid: 'old' });
    expect((await request(app).post('/api/auth/logout')).status).toBe(200);
    expect((await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${expired}`)).status).toBe(200);
    expect(query).not.toHaveBeenCalled();
  });

  it('treats a logged-out session as signed out', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: 2, username: 'u', email: 'u@example.com', role: 'user', is_active: true, revoked: true }] });
    const token = jwt.sign({ sub: 2 }, SECRET, { jwtid: 'session-3' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.body).toEqual({ authenticated: false });
    expect(query.mock.calls[0][1]).toEqual([2, 'session-3', (jwt.decode(token) as jwt.JwtPayload).iat]);
  });
});

describe('session cookie', () => {
  afterEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.VERCEL;
    delete process.env.COOKIE_SAMESITE;
  });
  const cookieFor = async () =>
    (await request(app).post('/api/auth/login').send({ password: 'test-password' })).headers['set-cookie'][0] as string;

  it('is SameSite=Lax where the web app and API share an origin', async () => {
    expect(await cookieFor()).toMatch(/SameSite=Lax/);
  });

  it('uses SameSite=None, which requires Secure, only for split-site production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.VERCEL = '';
    // Login in production needs an account; the cookie options are the same on logout.
    const cleared = (await request(app).post('/api/auth/logout')).headers['set-cookie'][0];
    expect(cleared).toMatch(/SameSite=None/);
    expect(cleared).toMatch(/Secure/);
    process.env.VERCEL = '1';
    const onVercel = (await request(app).post('/api/auth/logout')).headers['set-cookie'][0];
    expect(onVercel).toMatch(/SameSite=Lax/);
    expect(onVercel).toMatch(/Secure/);
  });

  it('can be set with COOKIE_SAMESITE', async () => {
    process.env.COOKIE_SAMESITE = 'Strict';
    expect(await cookieFor()).toMatch(/SameSite=Strict/);
  });
});

describe('headers', () => {
  it('does not advertise Express', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('login limits', () => {
  afterEach(() => {
    delete process.env.TRUST_PROXY;
    vi.resetModules();
  });

  it('caps guesses at one account from many addresses', async () => {
    vi.resetModules();
    process.env.TRUST_PROXY = '1';
    const { app: proxied } = await import('../src/app');
    const attempt = (n: number, identifier = 'Victim@Example.com') =>
      request(proxied)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `198.51.100.${n}`)
        .send({ identifier, password: 'guess' });
    for (let i = 1; i <= 30; i++) expect((await attempt(i)).status).toBe(401);
    const blocked = await attempt(31, ' victim@example.com ');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/this account/);
    expect((await attempt(32, 'someone-else@example.com')).status).toBe(401);
  });
});
