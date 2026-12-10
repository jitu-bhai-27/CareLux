import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config';

export type Role = 'patient' | 'doctor' | 'admin';

export interface AccessClaims {
  sub: string;
  role: Role;
  sid: string;
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function signAccess(userId: string, role: Role, sid: string): string {
  return jwt.sign({ role, sid } satisfies Omit<AccessClaims, 'sub'>, config.jwtSecret, {
    subject: userId,
    expiresIn: config.accessTtlSec,
    algorithm: 'HS256',
  });
}

export function verifyAccess(token: string): AccessClaims {
  const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  return { sub: String(p.sub), role: p.role as Role, sid: String(p.sid) };
}

/** Refresh token format: `<sessionId>.<random secret>`; only the hash of the secret is stored. */
export function newRefreshSecret(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function splitRefresh(token: string): { sid: string; secret: string } | null {
  const i = token.indexOf('.');
  if (i < 1) return null;
  return { sid: token.slice(0, i), secret: token.slice(i + 1) };
}
