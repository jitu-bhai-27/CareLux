import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware';
import { q } from '../db/pool';
import { wrap } from '../http';
import { pageSchema, uuid } from '../lib/schemas';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get(
  '/',
  wrap(async (req, res) => {
    const p = pageSchema.parse(req.query);
    const rows = await q(
      `SELECT id, type, title, body, deep_link, read_at, created_at FROM notifications
        WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`,
      [req.user!.id, p.limit, p.offset],
    );
    const [{ unread }] = await q<{ unread: number }>(`SELECT count(*)::int AS unread FROM notifications WHERE user_id=$1 AND read_at IS NULL`, [req.user!.id]);
    res.json({ unread, items: rows });
  }),
);

notificationsRouter.post(
  '/read',
  wrap(async (req, res) => {
    const b = z.object({ ids: z.array(uuid).max(100).optional() }).parse(req.body ?? {});
    await q(
      `UPDATE notifications SET read_at = now() WHERE user_id=$1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`,
      [req.user!.id, b.ids ?? null],
    );
    res.json({ ok: true });
  }),
);
