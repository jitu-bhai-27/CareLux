import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { requireAuth, requireRole } from '../auth/middleware';
import { q, q1 } from '../db/pool';
import { HttpError, wrap } from '../http';
import { addressSchema, isoDate, uuid } from '../lib/schemas';

export const meRouter = Router();
meRouter.use(requireAuth, requireRole('patient'));

meRouter.get(
  '/',
  wrap(async (req, res) => {
    const row = await q1(
      `SELECT u.id, u.phone, u.email, u.hide_last_seen, p.full_name, p.date_of_birth, p.gender,
              p.preferred_language, p.default_address, p.created_at
         FROM users u JOIN patient_profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [req.user!.id],
    );
    res.json({ ...row, profile_complete: !!row.full_name });
  }),
);

meRouter.put(
  '/',
  wrap(async (req, res) => {
    const b = z
      .object({
        full_name: z.string().trim().min(2).max(100),
        date_of_birth: isoDate.optional(),
        gender: z.enum(['female', 'male', 'other', 'prefer_not_to_say']).optional(),
        preferred_language: z.string().max(10).default('en'),
        default_address: addressSchema.nullable().optional(),
        hide_last_seen: z.boolean().optional(),
      })
      .parse(req.body);
    await q(
      `UPDATE patient_profiles SET full_name=$2, date_of_birth=$3, gender=$4, preferred_language=$5,
              default_address = COALESCE($6::jsonb, default_address) WHERE user_id=$1`,
      [req.user!.id, b.full_name, b.date_of_birth ?? null, b.gender ?? null, b.preferred_language, b.default_address ? JSON.stringify(b.default_address) : null],
    );
    if (b.hide_last_seen !== undefined) {
      await q(`UPDATE users SET hide_last_seen=$2, updated_at=now() WHERE id=$1`, [req.user!.id, b.hide_last_seen]);
    }
    res.json({ ok: true });
  }),
);

meRouter.put(
  '/device',
  wrap(async (req, res) => {
    const { push_token } = z.object({ push_token: z.string().min(10).max(500) }).parse(req.body);
    await q(`UPDATE device_sessions SET push_token=$2 WHERE id=$1`, [req.user!.sid, push_token]);
    res.json({ ok: true });
  }),
);

// ---- Dependents (family members) ----
const dependentSchema = z.object({
  full_name: z.string().trim().min(2).max(100),
  relation: z.string().trim().max(40).optional(),
  date_of_birth: isoDate.optional(),
  gender: z.enum(['female', 'male', 'other', 'prefer_not_to_say']).optional(),
});

meRouter.get(
  '/dependents',
  wrap(async (req, res) => {
    res.json({
      items: await q(`SELECT id, full_name, relation, date_of_birth, gender FROM dependents WHERE patient_id=$1 ORDER BY full_name`, [req.user!.id]),
    });
  }),
);

meRouter.post(
  '/dependents',
  wrap(async (req, res) => {
    const b = dependentSchema.parse(req.body);
    const [{ c }] = await q<{ c: number }>(`SELECT count(*)::int c FROM dependents WHERE patient_id=$1`, [req.user!.id]);
    if (c >= 10) throw new HttpError(422, 'dependent_limit', 'You can add up to 10 family members');
    const row = await q1(
      `INSERT INTO dependents (patient_id, full_name, relation, date_of_birth, gender) VALUES ($1,$2,$3,$4,$5)
       RETURNING id, full_name, relation, date_of_birth, gender`,
      [req.user!.id, b.full_name, b.relation ?? null, b.date_of_birth ?? null, b.gender ?? null],
    );
    res.status(201).json(row);
  }),
);

meRouter.put(
  '/dependents/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const b = dependentSchema.parse(req.body);
    const row = await q1(
      `UPDATE dependents SET full_name=$3, relation=$4, date_of_birth=$5, gender=$6
        WHERE id=$1 AND patient_id=$2 RETURNING id, full_name, relation, date_of_birth, gender`,
      [id, req.user!.id, b.full_name, b.relation ?? null, b.date_of_birth ?? null, b.gender ?? null],
    );
    if (!row) throw new HttpError(404, 'not_found', 'Family member not found');
    res.json(row);
  }),
);

meRouter.delete(
  '/dependents/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const used = await q1(`SELECT 1 FROM bookings WHERE dependent_id=$1 LIMIT 1`, [id]);
    if (used) throw new HttpError(409, 'dependent_in_use', 'This family member has appointments and cannot be removed');
    const r = await q(`DELETE FROM dependents WHERE id=$1 AND patient_id=$2 RETURNING id`, [id, req.user!.id]);
    if (!r.length) throw new HttpError(404, 'not_found', 'Family member not found');
    res.json({ ok: true });
  }),
);

// ---- Consent: which doctors may see my history ----
meRouter.get(
  '/access-grants',
  wrap(async (req, res) => {
    res.json({
      items: await q(
        `SELECT g.id, g.doctor_id, d.full_name AS doctor_name, g.scope, g.purpose, g.granted_at, g.expires_at, g.revoked_at
           FROM access_grants g JOIN doctors d ON d.user_id = g.doctor_id
          WHERE g.patient_id=$1 ORDER BY g.granted_at DESC`,
        [req.user!.id],
      ),
    });
  }),
);

meRouter.delete(
  '/access-grants/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const r = await q(
      `UPDATE access_grants SET revoked_at = now() WHERE id=$1 AND patient_id=$2 AND revoked_at IS NULL RETURNING id`,
      [id, req.user!.id],
    );
    if (!r.length) throw new HttpError(404, 'not_found', 'Access grant not found');
    await audit(req, 'consent.revoke', 'access_grant', id);
    res.json({ ok: true });
  }),
);

// ---- Sessions / devices ----
meRouter.get(
  '/sessions',
  wrap(async (req, res) => {
    const rows = await q(
      `SELECT id, device_name, platform, created_at, last_used_at, (id = $2) AS current
         FROM device_sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
      [req.user!.id, req.user!.sid],
    );
    res.json({ items: rows });
  }),
);

meRouter.delete(
  '/sessions/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const r = await q(`UPDATE device_sessions SET revoked_at = now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id`, [id, req.user!.id]);
    if (!r.length) throw new HttpError(404, 'not_found', 'Session not found');
    res.json({ ok: true });
  }),
);

// ---- Privacy requests (handled by admins in Phase 3) ----
meRouter.post(
  '/data-requests',
  wrap(async (req, res) => {
    const b = z.object({ type: z.enum(['export', 'delete', 'correction']), note: z.string().max(1000).optional() }).parse(req.body);
    const open = await q1(`SELECT 1 FROM data_requests WHERE user_id=$1 AND type=$2 AND status='open'`, [req.user!.id, b.type]);
    if (open) throw new HttpError(409, 'already_requested', 'You already have an open request of this type');
    const row = await q1(`INSERT INTO data_requests (user_id, type, note) VALUES ($1,$2,$3) RETURNING id, type, status, created_at`, [req.user!.id, b.type, b.note ?? null]);
    await audit(req, 'privacy.request', 'data_request', row.id, { type: b.type });
    res.status(201).json(row);
  }),
);
