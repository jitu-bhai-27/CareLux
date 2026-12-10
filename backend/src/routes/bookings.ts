import { Router } from 'express';
import { z } from 'zod';
import { audit, notify } from '../audit';
import { requireAuth, requireRole } from '../auth/middleware';
import { Db, q, q1, tx } from '../db/pool';
import { HttpError, wrap } from '../http';
import { addressSchema, pageSchema, uuid } from '../lib/schemas';
import { coversLocationSql, OPEN_NOW_SQL } from '../lib/sql';

export const bookingsRouter = Router();
bookingsRouter.use(requireAuth, requireRole('patient'));

const ACTIVE = ['requested', 'accepted', 'en_route', 'arrived', 'in_progress'];

const createSchema = z
  .object({
    doctor_id: uuid,
    service_type: z.enum(['home_visit', 'consultation', 'followup']),
    is_immediate: z.boolean().default(false),
    scheduled_at: z.string().datetime({ offset: true }).optional(),
    dependent_id: uuid.optional(),
    address: addressSchema,
    chief_complaint: z.string().trim().min(3).max(2000),
    share_history: z.boolean().default(false),
    // The app must run the emergency screen first; the server refuses to proceed without it.
    emergency_screen_passed: z.literal(true, { message: 'Emergency screening must be completed first' }),
  })
  .refine((b) => b.is_immediate || !!b.scheduled_at, { message: 'scheduled_at is required for a scheduled booking', path: ['scheduled_at'] });

/** Is this instant inside the doctor's weekly schedule (their timezone), slot-aligned, and not blocked by an exception? */
async function slotIsBookable(db: Db, doctorId: string, tz: string, whenIso: string): Promise<boolean> {
  const r = await q1<{ ok: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM doctor_schedules sc
          WHERE sc.doctor_id = $1
            AND sc.weekday = EXTRACT(dow FROM ($2::timestamptz AT TIME ZONE $3))::int
            AND ($2::timestamptz AT TIME ZONE $3)::time >= sc.start_time
            AND ($2::timestamptz AT TIME ZONE $3)::time + make_interval(mins => sc.slot_minutes) <= sc.end_time
            AND (EXTRACT(epoch FROM (($2::timestamptz AT TIME ZONE $3)::time - sc.start_time)) / 60)::int % sc.slot_minutes = 0)
       AND NOT EXISTS (
         SELECT 1 FROM schedule_exceptions e
          WHERE e.doctor_id = $1 AND $2::timestamptz >= e.starts_at AND $2::timestamptz < e.ends_at)
     ) AS ok`,
    [doctorId, whenIso, tz],
    db,
  );
  return !!r?.ok;
}

bookingsRouter.post(
  '/',
  wrap(async (req, res) => {
    const key = req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 100) {
      throw new HttpError(400, 'idempotency_key_required', 'Idempotency-Key header (8-100 chars) is required');
    }
    const b = createSchema.parse(req.body);
    const patientId = req.user!.id;
    const storedKey = `${patientId}:${key}`;

    const out = await tx(async (c) => {
      // Retry of the same request returns the original booking instead of creating another.
      const existing = await q1(`SELECT id FROM bookings WHERE idempotency_key = $1`, [storedKey], c);
      if (existing) return { id: existing.id as string, replay: true };

      const profile = await q1(`SELECT full_name FROM patient_profiles WHERE user_id=$1`, [patientId], c);
      if (!profile?.full_name) throw new HttpError(422, 'profile_incomplete', 'Complete your profile before booking');

      const d = await q1<any>(
        `SELECT d.user_id, d.timezone, d.accepting_bookings, d.home_visit_enabled, s.home_visit_eligible,
                fs.consultation_fee, fs.home_visit_fee, fs.followup_fee, fs.extra_charges_note,
                ${OPEN_NOW_SQL} AS is_open,
                ${coversLocationSql('$2::float8', '$3::float8', '$4::text')} AS covers
           FROM doctors d
           JOIN specialties s ON s.id = d.primary_specialty_id
           LEFT JOIN LATERAL (SELECT * FROM fee_schedules f WHERE f.doctor_id = d.user_id AND f.effective_from <= now()
                               ORDER BY f.effective_from DESC LIMIT 1) fs ON true
          WHERE d.user_id = $1 AND d.listed
          FOR SHARE OF d`,
        [b.doctor_id, b.address.lat ?? null, b.address.lng ?? null, b.address.pin_code],
        c,
      );
      if (!d) throw new HttpError(404, 'not_found', 'Doctor not found');
      if (!d.accepting_bookings) throw new HttpError(409, 'doctor_unavailable', 'This doctor is not accepting bookings right now');

      if (b.service_type === 'home_visit') {
        if (!d.home_visit_enabled || !d.home_visit_eligible) {
          throw new HttpError(422, 'home_visit_not_offered', 'This doctor does not offer home visits');
        }
        // A nearby clinic does not mean the doctor visits this address: service area must cover it.
        if (!d.covers) throw new HttpError(422, 'outside_service_area', 'This doctor does not visit your area');
      }

      const feeByType: Record<string, number | null> = {
        home_visit: d.home_visit_fee,
        consultation: d.consultation_fee,
        followup: d.followup_fee,
      };
      const fee = feeByType[b.service_type];
      if (fee === null || fee === undefined) throw new HttpError(422, 'service_not_offered', 'This service is not offered by the doctor');

      let scheduledAt: string | null = null;
      if (b.is_immediate) {
        if (d.is_open !== true) throw new HttpError(409, 'doctor_not_available_now', 'The doctor is not available right now. Choose a time slot instead.');
      } else {
        const when = new Date(b.scheduled_at!);
        if (when.getTime() < Date.now() + 30 * 60 * 1000) throw new HttpError(422, 'slot_in_past', 'Choose a time at least 30 minutes from now');
        if (when.getTime() > Date.now() + 90 * 24 * 3600 * 1000) throw new HttpError(422, 'slot_too_far', 'Choose a date within the next 90 days');
        if (!(await slotIsBookable(c, b.doctor_id, d.timezone, when.toISOString()))) {
          throw new HttpError(422, 'slot_not_available', 'That time is outside the doctor\'s available hours');
        }
        scheduledAt = when.toISOString();
      }

      if (b.dependent_id) {
        const dep = await q1(`SELECT 1 FROM dependents WHERE id=$1 AND patient_id=$2`, [b.dependent_id, patientId], c);
        if (!dep) throw new HttpError(404, 'dependent_not_found', 'Family member not found');
      }

      const [{ n }] = await q<{ n: number }>(`SELECT count(*)::int n FROM bookings WHERE patient_id=$1 AND status='requested'`, [patientId], c);
      if (n >= 10) throw new HttpError(429, 'too_many_requests', 'You have too many pending requests');

      const snapshot = {
        service_type: b.service_type,
        amount_paise: fee,
        currency: 'INR',
        paid_to: 'doctor_directly',
        extra_charges_note: d.extra_charges_note ?? null,
        captured_at: new Date().toISOString(),
      };

      let row: { id: string };
      try {
        // SAVEPOINT so a slot collision does not abort the whole transaction state.
        await c.query('SAVEPOINT ins');
        row = (await q1(
          `INSERT INTO bookings (idempotency_key, patient_id, dependent_id, doctor_id, service_type, is_immediate, scheduled_at,
                                 visit_address, visit_lat, visit_lng, chief_complaint, fee_snapshot, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'requested') RETURNING id`,
          [storedKey, patientId, b.dependent_id ?? null, b.doctor_id, b.service_type, b.is_immediate, scheduledAt,
           JSON.stringify(b.address), b.address.lat ?? null, b.address.lng ?? null, b.chief_complaint, JSON.stringify(snapshot)],
          c,
        ))!;
      } catch (e: any) {
        await c.query('ROLLBACK TO SAVEPOINT ins');
        if (e.code === '23505' && String(e.constraint).includes('bookings_slot_unique')) {
          throw new HttpError(409, 'slot_taken', 'That time was just taken. Please choose another slot.');
        }
        if (e.code === '23505' && String(e.constraint).includes('idempotency')) {
          const again = await q1(`SELECT id FROM bookings WHERE idempotency_key = $1`, [storedKey], c);
          if (again) return { id: again.id as string, replay: true };
        }
        throw e;
      }

      await q(`INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_id) VALUES ($1,NULL,'requested',$2)`, [row.id, patientId], c);
      if (b.share_history) {
        await q(
          `INSERT INTO access_grants (patient_id, doctor_id, scope, purpose, expires_at)
           VALUES ($1,$2,'visit_history','Shared with booking request', now() + interval '30 days')`,
          [patientId, b.doctor_id],
          c,
        );
        await audit(req, 'consent.grant', 'doctor', b.doctor_id, { booking_id: row.id }, c);
      }
      await notify(b.doctor_id, 'booking_requested', 'New booking request', `carelux://doctor/bookings/${row.id}`, null, c);
      await audit(req, 'booking.create', 'booking', row.id, {}, c);
      return { id: row.id, replay: false };
    });

    const booking = await loadBooking(out.id, patientId);
    res.status(out.replay ? 200 : 201).json(booking);
  }),
);

async function loadBooking(id: string, patientId: string) {
  const b = await q1<any>(
    `SELECT b.id, b.status, b.service_type, b.is_immediate, b.scheduled_at, b.visit_address, b.chief_complaint,
            b.fee_snapshot, b.created_at, b.dependent_id, dep.full_name AS dependent_name,
            d.user_id AS doctor_id, d.full_name AS doctor_name, d.photo_url AS doctor_photo, s.name AS specialty,
            d.clinic_name, v.id AS visit_id
       FROM bookings b
       JOIN doctors d ON d.user_id = b.doctor_id
       JOIN specialties s ON s.id = d.primary_specialty_id
       LEFT JOIN dependents dep ON dep.id = b.dependent_id
       LEFT JOIN visits v ON v.booking_id = b.id
      WHERE b.id = $1 AND b.patient_id = $2`,
    [id, patientId],
  );
  if (!b) throw new HttpError(404, 'not_found', 'Booking not found');
  b.history = await q(
    `SELECT h.to_status AS status, h.at, h.reason,
            CASE WHEN h.actor_id = $2 THEN 'you' WHEN h.actor_id IS NULL THEN 'system' ELSE 'doctor' END AS by
       FROM booking_status_history h WHERE h.booking_id = $1 ORDER BY h.id`,
    [id, patientId],
  );
  return b;
}

bookingsRouter.get(
  '/',
  wrap(async (req, res) => {
    const p = pageSchema.extend({ filter: z.enum(['upcoming', 'past', 'all']).default('all') }).parse(req.query);
    const cond =
      p.filter === 'upcoming' ? `AND b.status = ANY($4)` : p.filter === 'past' ? `AND NOT (b.status = ANY($4))` : `AND ($4::text[] IS NOT NULL)`;
    const rows = await q<any>(
      `SELECT b.id, b.status, b.service_type, b.scheduled_at, b.is_immediate, b.fee_snapshot, b.created_at,
              d.user_id AS doctor_id, d.full_name AS doctor_name, d.photo_url AS doctor_photo, s.name AS specialty,
              v.id AS visit_id, count(*) OVER() AS total
         FROM bookings b
         JOIN doctors d ON d.user_id = b.doctor_id
         JOIN specialties s ON s.id = d.primary_specialty_id
         LEFT JOIN visits v ON v.booking_id = b.id
        WHERE b.patient_id = $1 ${cond}
        ORDER BY COALESCE(b.scheduled_at, b.created_at) ${p.filter === 'upcoming' ? 'ASC' : 'DESC'}, b.id
        LIMIT $2 OFFSET $3`,
      [req.user!.id, p.limit, p.offset, ACTIVE],
    );
    res.json({ total: rows[0] ? Number(rows[0].total) : 0, items: rows.map(({ total: _t, ...r }) => r) });
  }),
);

bookingsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    res.json(await loadBooking(uuid.parse(req.params.id), req.user!.id));
  }),
);

bookingsRouter.post(
  '/:id/cancel',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { reason } = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    await tx(async (c) => {
      // Atomic transition: only succeeds if still cancellable, so a concurrent doctor action cannot be overwritten.
      const row = await q1<{ doctor_id: string; status: string }>(
        `UPDATE bookings SET status='cancelled_by_patient', updated_at = now()
          WHERE id=$1 AND patient_id=$2 AND status IN ('requested','accepted')
        RETURNING doctor_id, 'cancelled_by_patient' AS status`,
        [id, req.user!.id],
        c,
      );
      if (!row) {
        const exists = await q1(`SELECT status FROM bookings WHERE id=$1 AND patient_id=$2`, [id, req.user!.id], c);
        if (!exists) throw new HttpError(404, 'not_found', 'Booking not found');
        throw new HttpError(409, 'cannot_cancel', 'This booking can no longer be cancelled from the app');
      }
      await q(`INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_id, reason) VALUES ($1,NULL,'cancelled_by_patient',$2,$3)`, [id, req.user!.id, reason ?? null], c);
      await notify(row.doctor_id, 'booking_cancelled', 'A booking was cancelled', `carelux://doctor/bookings/${id}`, null, c);
      await audit(req, 'booking.cancel', 'booking', id, {}, c);
    });
    res.json(await loadBooking(id, req.user!.id));
  }),
);
