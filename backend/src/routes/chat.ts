import { Router } from 'express';
import { z } from 'zod';
import { notify } from '../audit';
import { requireAuth, requireRole } from '../auth/middleware';
import { q, q1, tx } from '../db/pool';
import { HttpError, wrap } from '../http';
import { escapeLike } from '../lib/sql';
import { uuid } from '../lib/schemas';
import { hub } from '../realtime/hub';
import { ALLOWED_MIME } from './attachments';

/** Chat is shared by the Patient app and the Doctor app (Phase 2). Admins never use these endpoints. */
export const chatRouter = Router();
chatRouter.use(requireAuth, requireRole('patient', 'doctor'));

export const blocksRouter = Router();
blocksRouter.use(requireAuth, requireRole('patient', 'doctor'));
export const messagesRouter = Router();
messagesRouter.use(requireAuth, requireRole('patient', 'doctor'));
export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireRole('patient', 'doctor'));

const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_EVERYONE_WINDOW_MS = 48 * 3600 * 1000;

interface Conv {
  id: string;
  patient_id: string;
  doctor_id: string;
  initiated_by: string;
  state: 'pending' | 'active' | 'closed';
}
const otherOf = (c: Conv, me: string) => (c.patient_id === me ? c.doctor_id : c.patient_id);

async function loadConv(id: string, userId: string): Promise<Conv> {
  const c = await q1<Conv>(`SELECT id, patient_id, doctor_id, initiated_by, state FROM conversations WHERE id=$1 AND (patient_id=$2 OR doctor_id=$2)`, [id, userId]);
  if (!c) throw new HttpError(404, 'not_found', 'Conversation not found');
  return c;
}

async function isBlockedEitherWay(a: string, b: string) {
  const r = await q1(`SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)`, [a, b]);
  return !!r;
}

/** A booking in any non-draft state between the pair counts as an existing relationship. */
async function hasRelationship(patientId: string, doctorId: string) {
  const r = await q1(`SELECT 1 FROM bookings WHERE patient_id=$1 AND doctor_id=$2 AND status <> 'draft' LIMIT 1`, [patientId, doctorId]);
  return !!r;
}

// ---------- Conversations ----------

chatRouter.post(
  '/',
  wrap(async (req, res) => {
    const me = req.user!;
    const b = z.object({ doctor_id: uuid.optional(), patient_id: uuid.optional() }).parse(req.body);
    let patientId: string, doctorId: string;
    if (me.role === 'patient') {
      if (!b.doctor_id) throw new HttpError(400, 'validation_error', 'doctor_id is required');
      patientId = me.id;
      doctorId = b.doctor_id;
      const d = await q1(`SELECT 1 FROM doctors WHERE user_id=$1 AND listed`, [doctorId]);
      if (!d) throw new HttpError(404, 'not_found', 'Doctor not found');
    } else {
      if (!b.patient_id) throw new HttpError(400, 'validation_error', 'patient_id is required');
      patientId = b.patient_id;
      doctorId = me.id;
    }
    if (await isBlockedEitherWay(patientId, doctorId)) throw new HttpError(403, 'cannot_message', 'You cannot message this user');

    const existing = await q1<Conv>(`SELECT id, patient_id, doctor_id, initiated_by, state FROM conversations WHERE patient_id=$1 AND doctor_id=$2`, [patientId, doctorId]);
    if (existing) return res.json({ id: existing.id, state: existing.state, created: false });

    const related = await hasRelationship(patientId, doctorId);
    // Doctors may only start a chat with someone they already have a booking with.
    if (me.role === 'doctor' && !related) throw new HttpError(403, 'no_relationship', 'You can message a patient only after they have booked or messaged you');
    const state = related ? 'active' : 'pending';

    const id = await tx(async (c) => {
      const row = await q1<{ id: string }>(
        `INSERT INTO conversations (patient_id, doctor_id, initiated_by, state) VALUES ($1,$2,$3,$4)
         ON CONFLICT (patient_id, doctor_id) DO UPDATE SET patient_id = EXCLUDED.patient_id RETURNING id`,
        [patientId, doctorId, me.id, state],
        c,
      );
      await q(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [row!.id, patientId, doctorId], c);
      return row!.id;
    });
    res.status(201).json({ id, state, created: true });
  }),
);

chatRouter.get(
  '/',
  wrap(async (req, res) => {
    const me = req.user!.id;
    const archived = req.query.archived === 'true';
    const rows = await q<any>(
      `SELECT c.id, c.state, c.initiated_by, c.last_message_at,
              CASE WHEN c.patient_id = $1 THEN c.doctor_id ELSE c.patient_id END AS other_id,
              CASE WHEN c.patient_id = $1 THEN d.full_name ELSE pp.full_name END AS other_name,
              CASE WHEN c.patient_id = $1 THEN d.photo_url ELSE NULL END AS other_photo,
              CASE WHEN c.patient_id = $1 THEN s.name ELSE NULL END AS other_specialty,
              CASE WHEN ou.hide_last_seen THEN NULL ELSE ou.last_seen_at END AS other_last_seen,
              cm.muted_until, cm.archived,
              EXISTS (SELECT 1 FROM user_blocks ub WHERE ub.blocker_id = $1 AND ub.blocked_id = ou.id) AS blocked_by_me,
              lm.type AS last_type, lm.sender_id AS last_sender, lm.sent_at AS last_sent_at,
              CASE WHEN lm.deleted_for_everyone_at IS NOT NULL THEN NULL ELSE left(lm.body, 80) END AS last_body,
              (lm.deleted_for_everyone_at IS NOT NULL) AS last_deleted,
              (SELECT count(*)::int FROM message_receipts rc JOIN messages m ON m.id = rc.message_id
                WHERE m.conversation_id = c.id AND rc.user_id = $1 AND rc.read_at IS NULL
                  AND m.deleted_for_everyone_at IS NULL) AS unread
         FROM conversations c
         JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1
         JOIN doctors d ON d.user_id = c.doctor_id
         JOIN specialties s ON s.id = d.primary_specialty_id
         JOIN patient_profiles pp ON pp.user_id = c.patient_id
         JOIN users ou ON ou.id = CASE WHEN c.patient_id = $1 THEN c.doctor_id ELSE c.patient_id END
         LEFT JOIN LATERAL (
           SELECT m.* FROM messages m WHERE m.conversation_id = c.id
              AND NOT EXISTS (SELECT 1 FROM message_deleted_for_user du WHERE du.message_id = m.id AND du.user_id = $1)
            ORDER BY m.sent_at DESC, m.id DESC LIMIT 1) lm ON true
        WHERE (c.patient_id = $1 OR c.doctor_id = $1) AND cm.archived = $2
          AND (c.state <> 'pending' OR c.initiated_by = $1 OR lm.id IS NOT NULL)
        ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`,
      [me, archived],
    );
    res.json({
      items: rows.map((r) => ({ ...r, other_online: hub.isOnline(r.other_id), muted: !!r.muted_until && new Date(r.muted_until) > new Date() })),
    });
  }),
);

chatRouter.put(
  '/:id/mute',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { until } = z.object({ until: z.union([z.string().datetime({ offset: true }), z.null()]) }).parse(req.body);
    await loadConv(id, req.user!.id);
    await q(`UPDATE conversation_members SET muted_until=$3 WHERE conversation_id=$1 AND user_id=$2`, [id, req.user!.id, until]);
    res.json({ ok: true });
  }),
);

chatRouter.put(
  '/:id/archive',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
    await loadConv(id, req.user!.id);
    await q(`UPDATE conversation_members SET archived=$3 WHERE conversation_id=$1 AND user_id=$2`, [id, req.user!.id, archived]);
    res.json({ ok: true });
  }),
);

/** Doctor decides on a patient's first message. */
for (const [action, next] of [['accept', 'active'], ['decline', 'closed']] as const) {
  chatRouter.post(
    `/:id/${action}`,
    requireRole('doctor'),
    wrap(async (req, res) => {
      const id = uuid.parse(req.params.id);
      const r = await q(
        `UPDATE conversations SET state=$3 WHERE id=$1 AND doctor_id=$2 AND state='pending' RETURNING id`,
        [id, req.user!.id, next],
      );
      if (!r.length) throw new HttpError(409, 'not_pending', 'This chat request is no longer pending');
      const c = await loadConv(id, req.user!.id);
      hub.emit(c.patient_id, { type: 'conversation.updated', conversation_id: id, state: next });
      res.json({ ok: true, state: next });
    }),
  );
}

// ---------- Messages ----------

const MESSAGE_SELECT = `
  SELECT m.id, m.conversation_id, m.sender_id, m.type, m.body, m.forwarded, m.edited_at, m.deleted_for_everyone_at, m.sent_at,
         a.id AS att_id, a.mime_type AS att_mime, a.size_bytes AS att_size,
         rm.id AS reply_id, rm.sender_id AS reply_sender, rm.type AS reply_type,
         CASE WHEN rm.deleted_for_everyone_at IS NULL THEN left(rm.body, 120) END AS reply_body,
         rc.delivered_at, rc.read_at
    FROM messages m
    LEFT JOIN attachments a ON a.id = m.attachment_id AND m.deleted_for_everyone_at IS NULL
    LEFT JOIN messages rm ON rm.id = m.reply_to_id
    LEFT JOIN message_receipts rc ON rc.message_id = m.id AND rc.user_id <> m.sender_id`;

function shape(r: any, viewer: string) {
  const deleted = !!r.deleted_for_everyone_at;
  const mine = r.sender_id === viewer;
  return {
    id: r.id,
    conversation_id: r.conversation_id,
    sender_id: r.sender_id,
    mine,
    type: r.type,
    body: deleted ? null : r.body,
    deleted,
    forwarded: r.forwarded,
    edited: !!r.edited_at,
    sent_at: r.sent_at,
    attachment: r.att_id ? { id: r.att_id, mime_type: r.att_mime, size_bytes: Number(r.att_size) } : null,
    reply_to: r.reply_id ? { id: r.reply_id, sender_id: r.reply_sender, type: r.reply_type, body: r.reply_body } : null,
    status: mine ? (r.read_at ? 'read' : r.delivered_at ? 'delivered' : 'sent') : undefined,
  };
}

async function loadMessage(id: string, viewer: string) {
  const r = await q1(`${MESSAGE_SELECT} WHERE m.id = $1`, [id]);
  return r ? shape(r, viewer) : null;
}

chatRouter.get(
  '/:id/messages',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const me = req.user!.id;
    const p = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(30),
        before: uuid.optional(),
        search: z.string().trim().min(1).max(100).optional(),
        media: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    await loadConv(id, me);
    const params: any[] = [id, me];
    const P = (v: unknown) => (params.push(v), `$${params.length}`);
    const where = [
      `m.conversation_id = $1`,
      `NOT EXISTS (SELECT 1 FROM message_deleted_for_user du WHERE du.message_id = m.id AND du.user_id = $2)`,
    ];
    if (p.before) where.push(`(m.sent_at, m.id) < (SELECT sent_at, id FROM messages WHERE id = ${P(p.before)})`);
    if (p.search) where.push(`m.deleted_for_everyone_at IS NULL AND m.body ILIKE ${P(`%${escapeLike(p.search)}%`)}`);
    if (p.media === 'true') where.push(`m.type IN ('image','video','document') AND m.deleted_for_everyone_at IS NULL`);
    const rows = await q<any>(`${MESSAGE_SELECT} WHERE ${where.join(' AND ')} ORDER BY m.sent_at DESC, m.id DESC LIMIT ${P(p.limit)}`, params);
    // Loading a conversation proves it reached this device.
    await q(`UPDATE message_receipts rc SET delivered_at = now() FROM messages m
              WHERE rc.message_id = m.id AND m.conversation_id = $1 AND rc.user_id = $2 AND rc.delivered_at IS NULL`, [id, me]);
    res.json({ items: rows.map((r) => shape(r, me)), has_more: rows.length === p.limit });
  }),
);

const sendSchema = z
  .object({
    client_msg_id: z.string().min(8).max(64),
    type: z.enum(['text', 'image', 'video', 'voice', 'document', 'location']).default('text'),
    body: z.string().max(4000).optional(),
    attachment_id: uuid.optional(),
    reply_to_id: uuid.optional(),
    forward_of: uuid.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.forward_of) return;
    if (b.type === 'text' && !b.body?.trim()) ctx.addIssue({ code: 'custom', path: ['body'], message: 'Message cannot be empty' });
    if (['image', 'video', 'voice', 'document'].includes(b.type) && !b.attachment_id) ctx.addIssue({ code: 'custom', path: ['attachment_id'], message: 'attachment_id is required' });
    if (b.type === 'location' && !/^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/.test(b.body ?? '')) ctx.addIssue({ code: 'custom', path: ['body'], message: 'Location must be "lat,lng"' });
  });

chatRouter.post(
  '/:id/messages',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const me = req.user!;
    const b = sendSchema.parse(req.body);
    const conv = await loadConv(id, me.id);
    const other = otherOf(conv, me.id);

    if (await isBlockedEitherWay(me.id, other)) throw new HttpError(403, 'cannot_message', 'You cannot message this user');
    if (conv.state === 'closed') throw new HttpError(403, 'conversation_closed', 'This conversation is closed');

    let type = b.type;
    let body = b.body?.trim() ?? null;
    let attachmentId = b.attachment_id ?? null;
    let forwarded = false;

    if (b.forward_of) {
      // Can forward only what you can currently see.
      const src = await q1<any>(
        `SELECT m.type, m.body, m.attachment_id FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE m.id=$1 AND (c.patient_id=$2 OR c.doctor_id=$2) AND m.deleted_for_everyone_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM message_deleted_for_user du WHERE du.message_id = m.id AND du.user_id = $2)`,
        [b.forward_of, me.id],
      );
      if (!src) throw new HttpError(404, 'not_found', 'Message not found');
      type = src.type; body = src.body; attachmentId = src.attachment_id; forwarded = true;
    } else if (attachmentId) {
      const a = await q1<any>(`SELECT owner_id, mime_type FROM attachments WHERE id=$1`, [attachmentId]);
      if (!a || a.owner_id !== me.id) throw new HttpError(404, 'attachment_not_found', 'Attachment not found');
      if (ALLOWED_MIME[a.mime_type] !== type) throw new HttpError(422, 'type_mismatch', 'Attachment does not match the message type');
    }

    if (b.reply_to_id) {
      const ok = await q1(`SELECT 1 FROM messages WHERE id=$1 AND conversation_id=$2`, [b.reply_to_id, id]);
      if (!ok) throw new HttpError(404, 'not_found', 'Message to reply to not found');
    }

    const msgId = await tx(async (c) => {
      // Lock the conversation row so the pending-limit check cannot be raced.
      const locked = await q1<{ state: string }>(`SELECT state FROM conversations WHERE id=$1 FOR UPDATE`, [id], c);
      if (locked!.state === 'closed') throw new HttpError(403, 'conversation_closed', 'This conversation is closed');

      const dup = await q1<{ id: string }>(`SELECT id FROM messages WHERE conversation_id=$1 AND sender_id=$2 AND client_msg_id=$3`, [id, me.id, b.client_msg_id], c);
      if (dup) return { id: dup.id, replay: true };

      if (locked!.state === 'pending' && me.role === 'patient') {
        // Anti-spam until the doctor responds: one text and one attachment.
        const counts = await q1<{ texts: number; media: number }>(
          `SELECT count(*) FILTER (WHERE type IN ('text','location'))::int AS texts, count(*) FILTER (WHERE type NOT IN ('text','location','system'))::int AS media
             FROM messages WHERE conversation_id=$1 AND sender_id=$2`, [id, me.id], c);
        const isText = type === 'text' || type === 'location';
        if ((isText && counts!.texts >= 1) || (!isText && counts!.media >= 1)) {
          throw new HttpError(429, 'waiting_for_doctor', 'Wait for the doctor to reply before sending more messages');
        }
      }

      const row = await q1<{ id: string }>(
        `INSERT INTO messages (conversation_id, sender_id, type, body, attachment_id, reply_to_id, forwarded, client_msg_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [id, me.id, type, body, attachmentId, b.reply_to_id ?? null, forwarded, b.client_msg_id], c);
      await q(`INSERT INTO message_receipts (message_id, user_id, delivered_at) VALUES ($1,$2,$3)`, [row!.id, other, hub.isOnline(other) ? new Date() : null], c);
      await q(`UPDATE conversations SET last_message_at = now(), state = CASE WHEN state='pending' AND $2 = 'doctor' THEN 'active' ELSE state END WHERE id=$1`, [id, me.role], c);
      // New messages reopen an archived chat for the recipient.
      await q(`UPDATE conversation_members SET archived=false WHERE conversation_id=$1 AND user_id=$2`, [id, other], c);

      const m = await q1<{ muted: boolean }>(`SELECT (muted_until IS NOT NULL AND muted_until > now()) AS muted FROM conversation_members WHERE conversation_id=$1 AND user_id=$2`, [id, other], c);
      if (!m?.muted) {
        const link = `carelux://chat/${id}`;
        const unreadSame = await q1(`SELECT 1 FROM notifications WHERE user_id=$1 AND type='chat_message' AND deep_link=$2 AND read_at IS NULL`, [other, link], c);
        // One unread notification per chat; content is never put in the notification.
        if (!unreadSame) await notify(other, 'chat_message', 'New message', link, null, c);
      }
      return { id: row!.id, replay: false };
    });

    const msg = await loadMessage(msgId.id, me.id);
    if (!msgId.replay) {
      hub.emit(other, { type: 'message.new', message: await loadMessage(msgId.id, other) });
      hub.emit(me.id, { type: 'message.new', message: msg });
    }
    res.status(msgId.replay ? 200 : 201).json(msg);
  }),
);

chatRouter.post(
  '/:id/read',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const me = req.user!.id;
    const { up_to } = z.object({ up_to: uuid.optional() }).parse(req.body ?? {});
    const conv = await loadConv(id, me);
    const rows = await q<{ message_id: string }>(
      `UPDATE message_receipts rc SET read_at = now(), delivered_at = COALESCE(rc.delivered_at, now())
         FROM messages m
        WHERE rc.message_id = m.id AND m.conversation_id = $1 AND rc.user_id = $2 AND rc.read_at IS NULL
          AND ($3::uuid IS NULL OR (m.sent_at, m.id) <= (SELECT sent_at, id FROM messages WHERE id = $3))
        RETURNING rc.message_id`,
      [id, me, up_to ?? null],
    );
    if (rows.length) {
      hub.emit(otherOf(conv, me), { type: 'message.receipt', status: 'read', conversation_id: id, message_ids: rows.map((r) => r.message_id) });
      await q(`UPDATE notifications SET read_at = now() WHERE user_id=$1 AND type='chat_message' AND deep_link=$2 AND read_at IS NULL`, [me, `carelux://chat/${id}`]);
    }
    res.json({ ok: true, read: rows.length });
  }),
);

messagesRouter.patch(
  '/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
    const m = await q1<any>(`SELECT id, conversation_id, sender_id, type, sent_at, deleted_for_everyone_at FROM messages WHERE id=$1`, [id]);
    if (!m || m.sender_id !== req.user!.id) throw new HttpError(404, 'not_found', 'Message not found');
    if (m.type !== 'text' || m.deleted_for_everyone_at) throw new HttpError(422, 'not_editable', 'This message cannot be edited');
    if (Date.now() - new Date(m.sent_at).getTime() > EDIT_WINDOW_MS) throw new HttpError(422, 'edit_window_closed', 'Messages can be edited for 15 minutes after sending');
    await q(`UPDATE messages SET body=$2, edited_at=now() WHERE id=$1`, [id, body]);
    const conv = await loadConv(m.conversation_id, req.user!.id);
    const other = otherOf(conv, req.user!.id);
    hub.emit(other, { type: 'message.edited', message: await loadMessage(id, other) });
    res.json(await loadMessage(id, req.user!.id));
  }),
);

messagesRouter.post(
  '/:id/delete',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const me = req.user!.id;
    const { scope } = z.object({ scope: z.enum(['me', 'everyone']) }).parse(req.body);
    const m = await q1<any>(
      `SELECT m.id, m.conversation_id, m.sender_id, m.sent_at FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.id=$1 AND (c.patient_id=$2 OR c.doctor_id=$2)`, [id, me]);
    if (!m) throw new HttpError(404, 'not_found', 'Message not found');
    if (scope === 'me') {
      await q(`INSERT INTO message_deleted_for_user (message_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, me]);
      return res.json({ ok: true });
    }
    if (m.sender_id !== me) throw new HttpError(403, 'forbidden', 'Only the sender can delete for everyone');
    if (Date.now() - new Date(m.sent_at).getTime() > DELETE_EVERYONE_WINDOW_MS) throw new HttpError(422, 'delete_window_closed', 'You can delete for everyone within 48 hours');
    // Body is erased; a report filed earlier keeps its own record.
    await q(`UPDATE messages SET deleted_for_everyone_at = now(), body = NULL WHERE id=$1 AND deleted_for_everyone_at IS NULL`, [id]);
    const conv = await loadConv(m.conversation_id, me);
    hub.emit(otherOf(conv, me), { type: 'message.deleted', conversation_id: m.conversation_id, message_id: id });
    res.json({ ok: true });
  }),
);

// ---------- Blocks & reports ----------

blocksRouter.get(
  '/',
  wrap(async (req, res) => {
    res.json({
      items: await q(
        `SELECT b.blocked_id AS user_id, COALESCE(d.full_name, pp.full_name) AS name, b.created_at
           FROM user_blocks b LEFT JOIN doctors d ON d.user_id = b.blocked_id LEFT JOIN patient_profiles pp ON pp.user_id = b.blocked_id
          WHERE b.blocker_id = $1 ORDER BY b.created_at DESC`,
        [req.user!.id],
      ),
    });
  }),
);

blocksRouter.post(
  '/',
  wrap(async (req, res) => {
    const { user_id } = z.object({ user_id: uuid }).parse(req.body);
    if (user_id === req.user!.id) throw new HttpError(400, 'validation_error', 'You cannot block yourself');
    const exists = await q1(`SELECT 1 FROM users WHERE id=$1 AND role IN ('patient','doctor')`, [user_id]);
    if (!exists) throw new HttpError(404, 'not_found', 'User not found');
    await q(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.user!.id, user_id]);
    res.json({ ok: true });
  }),
);

blocksRouter.delete(
  '/:userId',
  wrap(async (req, res) => {
    await q(`DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2`, [req.user!.id, uuid.parse(req.params.userId)]);
    res.json({ ok: true });
  }),
);

reportsRouter.post(
  '/',
  wrap(async (req, res) => {
    const me = req.user!.id;
    const b = z.object({
      target_type: z.enum(['conversation', 'message', 'review', 'user']),
      target_id: uuid,
      reason: z.string().trim().min(3).max(500),
    }).parse(req.body);

    // You can only report things you are actually part of.
    let allowed = false;
    if (b.target_type === 'conversation') allowed = !!(await q1(`SELECT 1 FROM conversations WHERE id=$1 AND (patient_id=$2 OR doctor_id=$2)`, [b.target_id, me]));
    else if (b.target_type === 'message') allowed = !!(await q1(`SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=$1 AND (c.patient_id=$2 OR c.doctor_id=$2)`, [b.target_id, me]));
    else if (b.target_type === 'review') allowed = !!(await q1(`SELECT 1 FROM reviews WHERE id=$1 AND (doctor_id=$2 OR patient_id=$2 OR status='published')`, [b.target_id, me]));
    else allowed = !!(await q1(`SELECT 1 FROM users WHERE id=$1 AND role IN ('patient','doctor')`, [b.target_id]));
    if (!allowed) throw new HttpError(404, 'not_found', 'Nothing to report');

    const dup = await q1(`SELECT id FROM abuse_reports WHERE reporter_id=$1 AND target_type=$2 AND target_id=$3 AND status='open'`, [me, b.target_type, b.target_id]);
    if (dup) return res.json({ id: dup.id, duplicate: true });
    const row = await q1(`INSERT INTO abuse_reports (reporter_id, target_type, target_id, reason) VALUES ($1,$2,$3,$4) RETURNING id`, [me, b.target_type, b.target_id, b.reason]);
    res.status(201).json({ id: row.id, duplicate: false });
  }),
);
