import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AuthUser } from '../types';
import pool from '../db/connection';

export const AUTH_COOKIE_NAME = 'fw_token';

/** Sessions are signed with this algorithm only; a token claiming any other is refused. */
export const JWT_ALGORITHM = 'HS256';

export interface SessionPayload {
  sub: string | number;
  username?: string;
  email?: string;
  role?: string;
  /** Session id, recorded in revoked_tokens when the session is logged out. */
  jti?: string;
  iat?: number;
  exp?: number;
}

export function verifySession(token: string, secret: string): SessionPayload {
  return jwt.verify(token, secret, { algorithms: [JWT_ALGORITHM] }) as SessionPayload;
}

/**
 * Loads the account behind a session, with whether the session has ended:
 * logged out on its own ($2, its id), or issued before the account last signed
 * out everywhere or changed its password ($3, when it was issued, in whole
 * seconds as tokens record it). Tokens from before session ids existed have no
 * jti and expire on their own.
 */
export const SESSION_USER_SQL = `
  SELECT u.id, u.username, u.email, u.role, u.is_active,
         (EXISTS (SELECT 1 FROM revoked_tokens r WHERE r.jti = $2)
          OR COALESCE($3::bigint < EXTRACT(EPOCH FROM u.sessions_valid_after), FALSE)) AS revoked
    FROM users u
   WHERE u.id = $1`;

/** Parameters for SESSION_USER_SQL. */
export function sessionParams(userId: number, payload: SessionPayload): [number, string | null, number | null] {
  return [userId, payload.jti ?? null, payload.iat ?? null];
}

export function extractToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return req.cookies?.[AUTH_COOKIE_NAME];
}

/* eslint-disable @typescript-eslint/no-namespace */
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
/* eslint-enable @typescript-eslint/no-namespace */

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('JWT_SECRET is not set — refusing request');
    return res.status(500).json({ error: 'Server misconfigured' });
  }

  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    const payload = verifySession(token, secret);
    req.user = {
      id: Number(payload.sub),
      username: payload.username || 'user',
      email: payload.email || '',
      role: payload.role === 'admin' ? 'admin' : 'user',
    };

    if (!Number.isInteger(req.user.id) || req.user.id <= 0) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    // Tokens are short-lived credentials, not the source of truth for account
    // status. Re-check the account so disabling a user or changing their role
    // takes effect immediately. Unit tests intentionally run without a DB.
    if (process.env.NODE_ENV === 'test') return next();
    pool.query(SESSION_USER_SQL, sessionParams(req.user.id, payload))
      .then(result => {
        const user = result.rows[0];
        if (!user || user.is_active === false) {
          return res.status(401).json({ error: 'Account is unavailable' });
        }
        if (user.revoked) {
          return res.status(401).json({ error: 'Invalid or expired session' });
        }
        req.user = {
          id: user.id,
          username: user.username,
          email: user.email,
          role: user.role === 'admin' ? 'admin' : 'user',
        };
        next();
      })
      .catch(() => res.status(503).json({ error: 'Authentication service unavailable' }));
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required' });
  }
  next();
}
