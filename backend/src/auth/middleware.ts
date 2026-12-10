import { NextFunction, Request, Response } from 'express';
import { q1 } from '../db/pool';
import { HttpError } from '../http';
import { Role, verifyAccess } from './tokens';

export interface AuthUser {
  id: string;
  role: Role;
  sid: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function authenticateToken(token: string): Promise<AuthUser> {
  let claims;
  try {
    claims = verifyAccess(token);
  } catch {
    throw new HttpError(401, 'invalid_token', 'Invalid or expired token');
  }
  // Session revocation and account suspension take effect immediately.
  const row = await q1<{ ok: boolean }>(
    `SELECT (s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active') AS ok
       FROM device_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND u.id = $2`,
    [claims.sid, claims.sub],
  );
  if (!row?.ok) throw new HttpError(401, 'session_ended', 'Session has ended. Please sign in again.');
  return { id: claims.sub, role: claims.role, sid: claims.sid };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const h = req.header('authorization') ?? '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return next(new HttpError(401, 'unauthenticated', 'Authentication required'));
  authenticateToken(m[1])
    .then((u) => {
      req.user = u;
      next();
    })
    .catch(next);
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new HttpError(403, 'forbidden', 'You do not have access to this resource'));
    }
    next();
  };
