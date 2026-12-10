import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware';
import { q, q1 } from '../db/pool';
import { HttpError, wrap } from '../http';
import { pageSchema, uuid } from '../lib/schemas';
import { coversLocationSql, escapeLike, haversine, LATEST_FEE_JOIN, OPEN_NOW_SQL } from '../lib/sql';

export const doctorsRouter = Router();
doctorsRouter.use(requireAuth, requireRole('patient'));

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const searchSchema = pageSchema.extend({
  q: z.string().trim().max(100).optional(),
  specialty_id: z.coerce.number().int().positive().optional(),
  problem_id: z.coerce.number().int().positive().optional(),
  language: z.string().trim().max(30).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_fee: z.coerce.number().int().min(0).optional(), // paise, applies to home visit fee
  min_experience: z.coerce.number().int().min(0).max(80).optional(),
  home_visit: bool.optional(),
  open_now: bool.optional(),
  serves_location: bool.optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  pin_code: z.string().regex(/^\d{6}$/).optional(),
  sort: z.enum(['nearest', 'farthest', 'rating', 'experience', 'fee_low', 'fee_high']).optional(),
});

/**
 * GET /doctors — only verified AND subscribed (listed) doctors.
 * `distance_km` is distance to the doctor's PUBLIC CLINIC, not a promise of a home visit;
 * `serves_your_location` says whether the doctor's configured service area covers the patient.
 */
doctorsRouter.get(
  '/',
  wrap(async (req, res) => {
    const f = searchSchema.parse(req.query);
    if ((f.lat === undefined) !== (f.lng === undefined)) {
      throw new HttpError(400, 'validation_error', 'lat and lng must be given together');
    }
    const params: any[] = [];
    const P = (v: unknown) => {
      params.push(v ?? null);
      return `$${params.length}`;
    };
    const pLat = P(f.lat);
    const pLng = P(f.lng);
    const pPin = P(f.pin_code);
    const lat = `${pLat}::float8`;
    const lng = `${pLng}::float8`;

    const where: string[] = ['d.listed'];
    if (f.q) {
      const like = P(`%${escapeLike(f.q)}%`);
      const exact = P(f.q);
      where.push(`(d.full_name ILIKE ${like} OR s.name ILIKE ${like} OR d.clinic_name ILIKE ${like}
                   OR d.platform_doctor_id = ${exact} OR a.registration_number = ${exact})`);
    }
    if (f.problem_id) {
      where.push(`d.primary_specialty_id IN (SELECT specialty_id FROM problem_categories WHERE id = ${P(f.problem_id)} AND specialty_id IS NOT NULL)`);
    }
    if (f.specialty_id) {
      const sp = P(f.specialty_id);
      where.push(`(d.primary_specialty_id = ${sp} OR s.parent_id = ${sp})`);
    }
    if (f.language) {
      where.push(`EXISTS (SELECT 1 FROM unnest(d.languages) l WHERE lower(l) = lower(${P(f.language)}))`);
    }
    if (f.min_rating !== undefined) where.push(`d.rating_avg >= ${P(f.min_rating)}`);
    if (f.min_experience !== undefined) where.push(`d.years_experience >= ${P(f.min_experience)}`);
    if (f.max_fee !== undefined) where.push(`fs.home_visit_fee <= ${P(f.max_fee)}`);
    if (f.home_visit) where.push(`d.home_visit_enabled AND s.home_visit_eligible`);

    const distance = `CASE WHEN ${lat} IS NULL OR d.clinic_lat IS NULL THEN NULL
                      ELSE ${haversine('d.clinic_lat', 'd.clinic_lng', lat, lng)} END`;
    const hasLoc = f.lat !== undefined || f.pin_code !== undefined;
    const serves = hasLoc ? coversLocationSql(lat, lng, `${pPin}`) : `(CASE WHEN ${pPin}::text IS NULL THEN NULL::boolean END)`;

    const outer: string[] = [];
    if (f.open_now) outer.push('is_open IS TRUE');
    if (f.serves_location) outer.push('serves_your_location IS TRUE');

    const sort = f.sort ?? (f.lat !== undefined ? 'nearest' : 'rating');
    const order: Record<string, string> = {
      nearest: 'distance_km ASC NULLS LAST, rating_avg DESC',
      farthest: 'distance_km DESC NULLS LAST, rating_avg DESC',
      rating: 'rating_avg DESC, rating_count DESC',
      experience: 'years_experience DESC NULLS LAST, rating_avg DESC',
      fee_low: 'home_visit_fee ASC NULLS LAST, rating_avg DESC',
      fee_high: 'home_visit_fee DESC NULLS LAST, rating_avg DESC',
    };
    const limit = P(f.limit);
    const offset = P(f.offset);

    const sql = `
      WITH base AS (
        SELECT d.user_id AS id, d.platform_doctor_id, d.full_name, d.photo_url, d.years_experience, d.languages,
               d.primary_specialty_id AS specialty_id, s.name AS specialty, d.clinic_name, d.clinic_address,
               d.rating_avg, d.rating_count, d.accepting_bookings,
               (d.home_visit_enabled AND s.home_visit_eligible) AS home_visit_available,
               fs.consultation_fee, fs.home_visit_fee, fs.followup_fee,
               ${distance} AS distance_km,
               ${OPEN_NOW_SQL} AS is_open,
               ${serves} AS serves_your_location
          FROM doctors d
          JOIN specialties s ON s.id = d.primary_specialty_id
          JOIN doctor_applications a ON a.id = d.application_id
          ${LATEST_FEE_JOIN}
         WHERE ${where.join(' AND ')}
      )
      SELECT *, count(*) OVER() AS total FROM base
       ${outer.length ? 'WHERE ' + outer.join(' AND ') : ''}
       ORDER BY ${order[sort]}, id
       LIMIT ${limit} OFFSET ${offset}`;
    const rows = await q<any>(sql, params);
    res.json({
      total: rows[0] ? Number(rows[0].total) : 0,
      sort,
      items: rows.map(({ total: _t, distance_km, ...r }) => ({
        ...r,
        distance_km: distance_km === null ? null : Math.round(distance_km * 10) / 10,
        // null means "availability not confirmed" (doctor has not set a schedule)
        availability: r.is_open === null ? 'not_confirmed' : r.is_open ? 'open' : 'closed',
      })),
    });
  }),
);

doctorsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const d = await q1<any>(
      `SELECT d.user_id AS id, d.platform_doctor_id, d.full_name, d.photo_url, d.bio, d.years_experience, d.languages,
              d.primary_specialty_id AS specialty_id, s.name AS specialty, d.clinic_name, d.clinic_address,
              d.home_visit_enabled AND s.home_visit_eligible AS home_visit_available, d.accepting_bookings,
              d.rating_avg, d.rating_count, d.timezone,
              a.qualification, a.registration_number, a.registration_council,
              fs.consultation_fee, fs.home_visit_fee, fs.followup_fee, fs.extra_charges_note,
              ${OPEN_NOW_SQL} AS is_open,
              EXISTS (SELECT 1 FROM favorites f WHERE f.doctor_id = d.user_id AND f.patient_id = $2) AS is_favorite
         FROM doctors d
         JOIN specialties s ON s.id = d.primary_specialty_id
         JOIN doctor_applications a ON a.id = d.application_id
         ${LATEST_FEE_JOIN}
        WHERE d.user_id = $1 AND d.listed`,
      [id, req.user!.id],
    );
    if (!d) throw new HttpError(404, 'not_found', 'Doctor not found');

    const [schedule, areas, dist] = await Promise.all([
      q(`SELECT weekday, to_char(start_time,'HH24:MI') AS start_time, to_char(end_time,'HH24:MI') AS end_time, slot_minutes
           FROM doctor_schedules WHERE doctor_id=$1 ORDER BY weekday, start_time`, [id]),
      // Centre coordinates are deliberately not exposed.
      q(`SELECT city, pin_code, radius_km FROM doctor_service_areas WHERE doctor_id=$1 ORDER BY city, pin_code`, [id]),
      q(`SELECT rating, count(*)::int AS count FROM reviews WHERE doctor_id=$1 AND status='published' GROUP BY rating`, [id]),
    ]);
    const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    for (const r of dist as any[]) distribution[String(r.rating)] = r.count;

    const { is_open, ...rest } = d;
    res.json({
      ...rest,
      availability: is_open === null ? 'not_confirmed' : is_open ? 'open' : 'closed',
      schedule,
      service_areas: areas,
      rating_distribution: distribution,
    });
  }),
);

/**
 * Times already taken or blocked, so the app can grey them out. Only instants are returned,
 * never who booked them.
 */
doctorsRouter.get(
  '/:id/busy',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(31).default(14) }).parse(req.query);
    const ok = await q1(`SELECT 1 FROM doctors WHERE user_id=$1 AND listed`, [id]);
    if (!ok) throw new HttpError(404, 'not_found', 'Doctor not found');
    const [booked, blocked] = await Promise.all([
      q<{ scheduled_at: string }>(
        `SELECT scheduled_at FROM bookings WHERE doctor_id=$1 AND scheduled_at IS NOT NULL
            AND status IN ('requested','accepted','en_route','arrived','in_progress')
            AND scheduled_at >= now() AND scheduled_at < now() + make_interval(days => $2)`,
        [id, days],
      ),
      q<{ starts_at: string; ends_at: string }>(
        `SELECT starts_at, ends_at FROM schedule_exceptions WHERE doctor_id=$1 AND ends_at >= now() AND starts_at < now() + make_interval(days => $2)`,
        [id, days],
      ),
    ]);
    res.json({ booked: booked.map((b) => b.scheduled_at), blocked });
  }),
);

doctorsRouter.get(
  '/:id/reviews',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const p = pageSchema.parse(req.query);
    const exists = await q1(`SELECT 1 FROM doctors WHERE user_id=$1 AND listed`, [id]);
    if (!exists) throw new HttpError(404, 'not_found', 'Doctor not found');
    const rows = await q<any>(
      `SELECT r.id, r.rating, r.communication, r.punctuality, r.professionalism, r.visit_experience, r.clarity,
              r.body, r.doctor_reply, r.created_at,
              -- first name + last initial only
              split_part(pp.full_name, ' ', 1) || CASE WHEN position(' ' in pp.full_name) > 0
                THEN ' ' || left(split_part(pp.full_name, ' ', 2), 1) || '.' ELSE '' END AS reviewer,
              true AS verified_visit,
              count(*) OVER() AS total
         FROM reviews r JOIN patient_profiles pp ON pp.user_id = r.patient_id
        WHERE r.doctor_id=$1 AND r.status='published'
        ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
      [id, p.limit, p.offset],
    );
    res.json({ total: rows[0] ? Number(rows[0].total) : 0, items: rows.map(({ total: _t, ...r }) => r) });
  }),
);
