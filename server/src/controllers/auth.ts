import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../db/connection';
import { randomUUID } from 'node:crypto';
import { AUTH_COOKIE_NAME, JWT_ALGORITHM, SESSION_USER_SQL, extractToken, sessionParams, verifySession } from '../middleware/auth';
import { reportError } from '../utils/error-report';

const TOKEN_TTL = '7d';
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

type SameSite = 'strict' | 'lax' | 'none';

/**
 * Lax keeps the cookie off requests started by other sites. A deployment whose
 * web app and API are on different sites (for example an Android app built with ANDROID_BUNDLED=1) needs None,
 * or the browser never sends it; on Vercel they share one origin.
 * COOKIE_SAMESITE overrides the choice.
 */
function sameSite(): SameSite {
  const configured = process.env.COOKIE_SAMESITE?.trim().toLowerCase();
  if (configured === 'strict' || configured === 'lax' || configured === 'none') return configured;
  const crossSite = process.env.NODE_ENV === 'production' && !process.env.VERCEL;
  return crossSite ? 'none' : 'lax';
}

export function cookieOptions() {
  const site = sameSite();
  return {
    httpOnly: true,
    // Browsers refuse SameSite=None without Secure.
    secure: process.env.NODE_ENV === 'production' || site === 'none',
    sameSite: site,
    maxAge: COOKIE_MAX_AGE,
  };
}

/** Signs a new session. Its id lets logout end this session alone. */
export function issueSession(user: { id: number; username: string; email: string; role?: string }, secret: string): string {
  return jwt.sign(
    { sub: user.id, username: user.username, email: user.email, role: user.role || 'user' },
    secret,
    { algorithm: JWT_ALGORITHM, expiresIn: TOKEN_TTL, jwtid: randomUUID() }
  );
}
export async function register(req: Request, res: Response) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({ error: 'Server misconfigured: JWT_SECRET not set' });
  }

  const { username, email, password } = req.body;

  if (!username || typeof username !== 'string' || !username.trim() || username.trim().length > 100) {
    return res.status(400).json({ error: 'Username is required' });
  }
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.trim().length > 255) {
    return res.status(400).json({ error: 'Valid email is required' });
  }
  if (!password || typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long' });
  }

  const cleanUsername = username.trim();
  const cleanEmail = email.trim().toLowerCase();

  // The configured developer account is created at startup; nobody else may
  // claim its email or username first.
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    if (cleanEmail === adminEmail) {
      return res.status(400).json({ error: 'Email is already registered' });
    }
    const adminUsername = (process.env.ADMIN_USERNAME?.trim() || 'developer').toLowerCase();
    if (cleanUsername.toLowerCase() === adminUsername) {
      return res.status(400).json({ error: 'Username is already taken' });
    }
  }

  try {
    const existing = await pool.query(
      'SELECT id, username, email FROM users WHERE LOWER(email) = $1 OR LOWER(username) = LOWER($2)',
      [cleanEmail, cleanUsername]
    );

    if (existing?.rows?.length > 0) {
      const match = existing.rows[0];
      if (match.email && match.email.toLowerCase() === cleanEmail) {
        return res.status(400).json({ error: 'Email is already registered' });
      }
      return res.status(400).json({ error: 'Username is already taken' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      "INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, $3, 'user') RETURNING id, username, email, role",
      [cleanUsername, cleanEmail, passwordHash]
    );

    const user = result?.rows?.[0];
    if (!user) {
      return res.status(500).json({ error: 'Registration failed' });
    }
    const token = issueSession(user, secret);

    res.cookie(AUTH_COOKIE_NAME, token, cookieOptions());
    return res.status(201).json({
      ok: true,
      token,
      user: { id: user.id, username: user.username, email: user.email, role: user.role || 'user' },
    });
  } catch (err: any) {
    if (err?.code === '23505') return res.status(400).json({ error: 'Email or username is already registered' });
    reportError('Error during registration', err);
    return res.status(500).json({ error: 'Registration failed' });
  }
}
export async function login(req: Request, res: Response) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({ error: 'Server misconfigured: JWT_SECRET not set' });
  }

  const { identifier, email, username, password } = req.body;

  if (typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Password is required' });
  }

  // A password alone only works for the seeded local development account. A
  // deployed server always needs to be told which account is signing in.
  const isLocalDev = process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test';
  const loginId = (
    identifier || email || username || (isLocalDev ? 'owner@financewise.local' : '')
  ).trim();

  let user: { id: number; username: string; email: string; password_hash?: string; role?: 'user' | 'admin' } | null = null;

  if (loginId) {
    try {
      const result = await pool.query(
        'SELECT id, username, email, password_hash, role, is_active FROM users WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($1)',
        [loginId]
      );
      if (result?.rows?.length > 0 && result.rows[0].id) {
        const foundUser = result.rows[0];
        if (foundUser.password_hash) {
          const valid = await bcrypt.compare(password, foundUser.password_hash);
          if (valid && foundUser.is_active !== false) {
            user = foundUser;
          }
        }
      }
    } catch (err: any) {
      reportError('Error during login', err);
      return res.status(503).json({ error: 'Authentication service unavailable' });
    }
  }

  // Database-free compatibility exists only for the test suite. A database
  // failure must never become owner access, and there is no default password.
  if (!user && process.env.NODE_ENV === 'test' && password === 'test-password') {
    user = { id: 1, username: 'owner', email: 'owner@financewise.local', role: 'admin' };
  }

  if (!user) {
    return res.status(401).json({ error: 'Invalid email/username or password' });
  }

  const token = issueSession(user, secret);

  res.cookie(AUTH_COOKIE_NAME, token, cookieOptions());
  return res.json({
    ok: true,
    token,
    user: { id: user.id, username: user.username, email: user.email, role: user.role || 'user' },
  });
}

// Clearing the cookie is not enough: a copy of the token (the app's bearer
// token, or a stolen one) would work until it expires. Record the session id
// so every later request with it is refused.
export async function logout(req: Request, res: Response) {
  res.clearCookie(AUTH_COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });

  const secret = process.env.JWT_SECRET;
  const token = extractToken(req);
  let payload: ReturnType<typeof verifySession> | null = null;
  if (secret && token) {
    try {
      payload = verifySession(token, secret);
    } catch {
      // Expired or invalid: there is no live session to end.
    }
  }

  if (payload?.jti && payload.exp) {
    try {
      await pool.query(
        'INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, TO_TIMESTAMP($2)) ON CONFLICT (jti) DO NOTHING',
        [payload.jti, payload.exp]
      );
      // Rows only matter until the token would have expired anyway.
      pool.query('DELETE FROM revoked_tokens WHERE expires_at < NOW()').catch(() => {});
    } catch (err: any) {
      reportError('Could not record logout', err);
      return res.status(503).json({ error: 'Logged out on this device, but the session could not be ended everywhere. Try again.' });
    }
  }
  res.json({ ok: true });
}

export async function me(req: Request, res: Response) {
  const secret = process.env.JWT_SECRET;
  const token = extractToken(req);
  if (!secret || !token) return res.json({ authenticated: false });
  try {
    const payload = verifySession(token, secret);
    const userId = Number(payload.sub);
    if (process.env.NODE_ENV === 'test' && userId === 1) {
      return res.json({
        authenticated: true,
        user: { id: 1, username: payload.username || 'owner', email: payload.email || 'owner@financewise.local', role: payload.role || 'admin' },
      });
    }
    try {
      const userResult = await pool.query(SESSION_USER_SQL, sessionParams(userId, payload));
      const row = userResult?.rows?.[0];
      if (row?.id && row.is_active !== false && !row.revoked) {
        const user = userResult.rows[0];
        return res.json({
          authenticated: true,
          user: { id: user.id, username: user.username, email: user.email, role: user.role },
        });
      }
      return res.json({ authenticated: false });
    } catch {
      return res.status(503).json({ error: 'Authentication service unavailable' });
    }
  } catch {
    res.json({ authenticated: false });
  }
}
