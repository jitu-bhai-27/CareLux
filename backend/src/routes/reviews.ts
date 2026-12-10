import { Router } from 'express';
import { z } from 'zod';
import { audit, notify } from '../audit';
import { requireAuth, requireRole } from '../auth/middleware';
import { q, q1, tx } from '../db/pool';
import { HttpError, wrap } from '../http';
import { uuid } from '../lib/schemas';

export const reviewsRouter = Router();
reviewsRouter.use(requireAuth, requireRole('patient'));

const star = z.number().int().min(1).max(5);
const REVIEW_WINDOW_DAYS = 60;

/** POST /visits/:id/review — only the patient of a COMPLETED visit, once, within the review window. */
reviewsRouter.post(
  '/:id/review',
  wrap(async (req, res) => {
    const visitId = uuid.parse(req.params.id);
    const b = z
      .object({
        rating: star,
        communication: star.optional(),
        punctuality: star.optional(),
        professionalism: star.optional(),
        visit_experience: star.optional(),
        clarity: star.optional(),
        body: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);

    const review = await tx(async (c) => {
      const v = await q1<any>(
        `SELECT v.id, v.doctor_id, v.completed_at, bk.status
           FROM visits v JOIN bookings bk ON bk.id = v.booking_id
          WHERE v.id=$1 AND v.patient_id=$2`,
        [visitId, req.user!.id],
        c,
      );
      if (!v) throw new HttpError(404, 'not_found', 'Visit not found');
      if (v.status !== 'completed') throw new HttpError(422, 'visit_not_completed', 'You can review a doctor after the visit is completed');
      if (v.completed_at && Date.now() - new Date(v.completed_at).getTime() > REVIEW_WINDOW_DAYS * 86400000) {
        throw new HttpError(422, 'review_window_closed', `Reviews can be added within ${REVIEW_WINDOW_DAYS} days of the visit`);
      }
      let row;
      try {
        row = await q1(
          `INSERT INTO reviews (visit_id, patient_id, doctor_id, rating, communication, punctuality, professionalism, visit_experience, clarity, body)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, rating, body, created_at`,
          [visitId, req.user!.id, v.doctor_id, b.rating, b.communication ?? null, b.punctuality ?? null, b.professionalism ?? null,
           b.visit_experience ?? null, b.clarity ?? null, b.body ?? null],
          c,
        );
      } catch (e: any) {
        if (e.code === '23505') throw new HttpError(409, 'already_reviewed', 'You have already reviewed this visit');
        throw e;
      }
      await q(
        `UPDATE doctors SET
           rating_avg = COALESCE((SELECT round(avg(rating)::numeric, 2) FROM reviews WHERE doctor_id=$1 AND status='published'), 0),
           rating_count = (SELECT count(*) FROM reviews WHERE doctor_id=$1 AND status='published')
         WHERE user_id=$1`,
        [v.doctor_id],
        c,
      );
      await notify(v.doctor_id, 'review_received', 'You received a new review', `carelux://doctor/reviews`, null, c);
      await audit(req, 'review.create', 'review', row.id, {}, c);
      return row;
    });
    res.status(201).json(review);
  }),
);
