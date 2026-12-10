import crypto from 'crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { audit } from '../audit';
import { requireAuth } from '../auth/middleware';
import { sms } from '../auth/sms';
import { newRefreshSecret, safeEqualHex, sha256, signAccess, splitRefresh } from '../auth/tokens';
import { config, isProd } from '../config';
import { q, q1, tx } from '../db/pool';
import { HttpError, wrap } from '../http';

export const authRouter = Router();

export function normalizePhone(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '');
  if (/^[6-9]\d{9}$/.test(s)) return `+91${s}`;
  if (/^91[6-9]\d{9}$/.test(s)) return `+${s}`;
  if (/^\+[1-9]\d{9,14}$/.test(s)) return s;
  return null;
}

const phoneSchema = z
  .string()
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number' });
    return n ?? '';
  });

const ipLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: isProd ? 30 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many requests. Try again later.' } },
});

authRouter.post(
  '/otp/request',
  ipLimiter,
  wrap(async (req, res) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    const [{ c }] = await q<{ c: number }>(
      `SELECT count(*)::int AS c FROM otp_codes WHERE phone=$1 AND created_at > now() - interval '10 minutes'`,
      [phone],
    );
    if (c >= 3) throw new HttpError(429, 'otp_rate_limited', 'Too many codes requested. Try again in a few minutes.');
    const code = String(crypto.randomInt(100000, 1000000));
    await q(
      `INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES ($1,$2, now() + make_interval(secs => $3))`,
      [phone, sha256(`${code}:${phone}`), config.otpTtlSec],
    );
    await sms.send(phone, `Your CareLux verification code is ${code}. It expires in 5 minutes.`);
    // Same response whether or not the number already has an account (no enumeration).
    res.json({ ok: true, expires_in: config.otpTtlSec, ...(isProd ? {} : { dev_otp: code }) });
  }),
);

const deviceSchema = z
  .object({
    name: z.string().max(100).optional(),
    platform: z.enum(['ios', 'android', 'web']).optional(),
    push_token: z.string().max(500).optional(),
  })
  .optional();

async function issueSession(userId: string, device: z.infer<typeof deviceSchema>) {
  const secret = newRefreshSecret();
  const row = await q1<{ id: string }>(
    `INSERT INTO device_sessions (user_id, refresh_token_hash, device_name, platform, push_token, expires_at, last_used_at)
     VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6), now()) RETURNING id`,
    [userId, sha256(secret), device?.name ?? null, device?.platform ?? null, device?.push_token ?? null, config.refreshTtlDays],
  );
  return { sid: row!.id, refresh_token: `${row!.id}.${secret}` };
}

authRouter.post(
  '/otp/verify',
  ipLimiter,
  wrap(async (req, res) => {
    const body = z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/), device: deviceSchema }).parse(req.body);
    const otp = await q1<{ id: string; code_hash: string; attempts: number }>(
      `SELECT id, code_hash, attempts FROM otp_codes
        WHERE phone=$1 AND consumed_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1`,
      [body.phone],
    );
    if (!otp) throw new HttpError(401, 'invalid_otp', 'Code is invalid or expired');
    if (otp.attempts >= 5) throw new HttpError(429, 'otp_locked', 'Too many wrong attempts. Request a new code.');
    if (!safeEqualHex(otp.code_hash, sha256(`${body.code}:${body.phone}`))) {
      await q(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1`, [otp.id]);
      throw new HttpError(401, 'invalid_otp', 'Code is invalid or expired');
    }
    // Consume atomically so a code can be used once even with parallel requests.
    const used = await q(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1 AND consumed_at IS NULL RETURNING id`, [otp.id]);
    if (!used.length) throw new HttpError(401, 'invalid_otp', 'Code is invalid or expired');

    const result = await tx(async (c) => {
      let user = await q1<{ id: string; role: string; status: string }>(
        `SELECT id, role, status FROM users WHERE phone=$1`,
        [body.phone],
        c,
      );
      let isNew = false;
      if (!user) {
        user = (await q1(
          `INSERT INTO users (role, phone) VALUES ('patient', $1) RETURNING id, role, status`,
          [body.phone],
          c,
        ))!;
        await q(`INSERT INTO patient_profiles (user_id) VALUES ($1)`, [user.id], c);
        isNew = true;
      }
      return { user, isNew };
    });
    if (result.user.role !== 'patient') throw new HttpError(403, 'wrong_app', 'Please use the CareLux Doctor app to sign in');
    if (result.user.status !== 'active') throw new HttpError(403, 'account_disabled', 'This account is not active');

    const s = await issueSession(result.user.id, body.device);
    const profile = await q1<{ full_name: string }>(`SELECT full_name FROM patient_profiles WHERE user_id=$1`, [result.user.id]);
    res.json({
      access_token: signAccess(result.user.id, 'patient', s.sid),
      refresh_token: s.refresh_token,
      expires_in: config.accessTtlSec,
      is_new_user: result.isNew,
      profile_complete: !!profile?.full_name,
    });
  }),
);

authRouter.post(
  '/refresh',
  ipLimiter,
  wrap(async (req, res) => {
    const { refresh_token } = z.object({ refresh_token: z.string().min(10).max(300) }).parse(req.body);
    const parts = splitRefresh(refresh_token);
    if (!parts || !/^[0-9a-f-]{36}$/.test(parts.sid)) throw new HttpError(401, 'invalid_refresh', 'Invalid refresh token');
    const s = await q1<any>(
      `SELECT s.*, u.role, u.status FROM device_sessions s JOIN users u ON u.id = s.user_id WHERE s.id=$1`,
      [parts.sid],
    );
    if (!s) throw new HttpError(401, 'invalid_refresh', 'Invalid refresh token');
    const h = sha256(parts.secret);
    if (s.prev_refresh_token_hash && safeEqualHex(s.prev_refresh_token_hash, h)) {
      // An already-rotated token was replayed: assume theft, end every session of this user.
      await q(`UPDATE device_sessions SET revoked_at = now() WHERE user_id=$1 AND revoked_at IS NULL`, [s.user_id]);
      await audit(null, 'auth.refresh_reuse_detected', 'user', s.user_id);
      throw new HttpError(401, 'session_ended', 'Session has ended. Please sign in again.');
    }
    if (!safeEqualHex(s.refresh_token_hash, h)) {
      // Valid session id but wrong secret: an older rotated token or a forgery. Either way end this session.
      if (!s.revoked_at) {
        await q(`UPDATE device_sessions SET revoked_at = now() WHERE id=$1 AND revoked_at IS NULL`, [s.id]);
        await audit(null, 'auth.refresh_mismatch', 'device_session', s.id);
      }
      throw new HttpError(401, 'invalid_refresh', 'Invalid refresh token');
    }
    if (s.revoked_at || new Date(s.expires_at) < new Date() || s.status !== 'active') {
      throw new HttpError(401, 'invalid_refresh', 'Invalid refresh token');
    }
    const next = newRefreshSecret();
    const upd = await q(
      `UPDATE device_sessions SET prev_refresh_token_hash = refresh_token_hash, refresh_token_hash=$2,
              last_used_at = now(), expires_at = now() + make_interval(days => $3)
        WHERE id=$1 AND refresh_token_hash=$4 AND revoked_at IS NULL RETURNING id`,
      [s.id, sha256(next), config.refreshTtlDays, s.refresh_token_hash],
    );
    if (!upd.length) throw new HttpError(401, 'invalid_refresh', 'Invalid refresh token');
    res.json({
      access_token: signAccess(s.user_id, s.role, s.id),
      refresh_token: `${s.id}.${next}`,
      expires_in: config.accessTtlSec,
    });
  }),
);

authRouter.post(
  '/logout',
  requireAuth,
  wrap(async (req, res) => {
    await q(`UPDATE device_sessions SET revoked_at = now() WHERE id=$1`, [req.user!.sid]);
    res.json({ ok: true });
  }),
);
