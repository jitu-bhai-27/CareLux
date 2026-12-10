import { Request } from 'express';
import { Db, pool } from './db/pool';

export async function audit(
  req: Request | null,
  action: string,
  objectType: string,
  objectId: string | null,
  meta: Record<string, unknown> = {},
  db: Db = pool,
  reason?: string,
) {
  await db.query(
    `INSERT INTO audit_events (actor_id, actor_role, action, object_type, object_id, reason, ip, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      req?.user?.id ?? null,
      req?.user?.role ?? null,
      action,
      objectType,
      objectId,
      reason ?? null,
      req?.ip ?? null,
      JSON.stringify(meta),
    ],
  );
}

export async function notify(
  userId: string,
  type: string,
  title: string,
  deepLink: string,
  body: string | null = null,
  db: Db = pool,
) {
  // body must never contain medical detail (lock-screen safe).
  await db.query(
    `INSERT INTO notifications (user_id, type, title, body, deep_link) VALUES ($1,$2,$3,$4,$5)`,
    [userId, type, title, body, deepLink],
  );
}
