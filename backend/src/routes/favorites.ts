import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware';
import { q } from '../db/pool';
import { HttpError, wrap } from '../http';
import { uuid } from '../lib/schemas';
import { LATEST_FEE_JOIN, OPEN_NOW_SQL } from '../lib/sql';

export const favoritesRouter = Router();
favoritesRouter.use(requireAuth, requireRole('patient'));

favoritesRouter.get(
  '/',
  wrap(async (req, res) => {
    const rows = await q<any>(
      `SELECT d.user_id AS id, d.full_name, d.photo_url, s.name AS specialty, d.years_experience,
              d.rating_avg, d.rating_count, d.listed, fs.home_visit_fee, ${OPEN_NOW_SQL} AS is_open
         FROM favorites f
         JOIN doctors d ON d.user_id = f.doctor_id
         JOIN specialties s ON s.id = d.primary_specialty_id
         ${LATEST_FEE_JOIN}
        WHERE f.patient_id = $1 ORDER BY f.created_at DESC`,
      [req.user!.id],
    );
    // An unlisted doctor stays visible so the patient understands why booking is off.
    res.json({
      items: rows.map(({ is_open, ...r }) => ({
        ...r,
        availability: !r.listed ? 'unavailable' : is_open === null ? 'not_confirmed' : is_open ? 'open' : 'closed',
      })),
    });
  }),
);

favoritesRouter.put(
  '/:doctorId',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.doctorId);
    const ok = await q(`SELECT 1 FROM doctors WHERE user_id=$1 AND listed`, [id]);
    if (!ok.length) throw new HttpError(404, 'not_found', 'Doctor not found');
    await q(`INSERT INTO favorites (patient_id, doctor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.user!.id, id]);
    res.json({ ok: true });
  }),
);

favoritesRouter.delete(
  '/:doctorId',
  wrap(async (req, res) => {
    await q(`DELETE FROM favorites WHERE patient_id=$1 AND doctor_id=$2`, [req.user!.id, uuid.parse(req.params.doctorId)]);
    res.json({ ok: true });
  }),
);
