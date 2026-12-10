import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../auth/middleware';
import { config } from '../config';
import { q, q1 } from '../db/pool';
import { HttpError, wrap } from '../http';
import { uuid } from '../lib/schemas';

export const attachmentsRouter = Router();
attachmentsRouter.use(requireAuth);

export const ALLOWED_MIME: Record<string, 'image' | 'video' | 'voice' | 'document'> = {
  'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'image/heic': 'image',
  'video/mp4': 'video', 'video/quicktime': 'video',
  'audio/mpeg': 'voice', 'audio/mp4': 'voice', 'audio/x-m4a': 'voice', 'audio/m4a': 'voice', 'audio/aac': 'voice',
  'audio/ogg': 'voice', 'audio/webm': 'voice', 'audio/3gpp': 'voice',
  'application/pdf': 'document',
};

fs.mkdirSync(config.uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, _file, cb) => cb(null, crypto.randomUUID()), // original name is never used on disk
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME[file.mimetype]) return cb(new HttpError(415, 'unsupported_type', 'This file type is not allowed'));
    cb(null, true);
  },
});

/** Cheap content check for types with fixed signatures, so a renamed file is rejected. */
function signatureOk(file: string, mime: string): boolean {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(8);
  fs.readSync(fd, buf, 0, 8, 0);
  fs.closeSync(fd);
  if (mime === 'application/pdf') return buf.subarray(0, 4).toString('latin1') === '%PDF';
  if (mime === 'image/png') return buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return true;
}

attachmentsRouter.post(
  '/',
  upload.single('file'),
  wrap(async (req, res) => {
    const f = req.file;
    if (!f) throw new HttpError(400, 'file_required', 'Attach a file in the "file" field');
    if (!signatureOk(f.path, f.mimetype)) {
      fs.rmSync(f.path, { force: true });
      throw new HttpError(415, 'content_mismatch', 'File content does not match its type');
    }
    // PENDING before launch: malware scanning (scanned_clean stays NULL = not scanned).
    const row = await q1(
      `INSERT INTO attachments (owner_id, storage_key, mime_type, size_bytes) VALUES ($1,$2,$3,$4)
       RETURNING id, mime_type, size_bytes, created_at`,
      [req.user!.id, path.basename(f.path), f.mimetype, f.size],
    );
    res.status(201).json({ ...row, kind: ALLOWED_MIME[f.mimetype] });
  }),
);

/** Who may download: the uploader, a member of a conversation where it was sent, or the patient/doctor of the visit. */
attachmentsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const a = await q1<any>(
      `SELECT a.* FROM attachments a
        WHERE a.id = $1 AND a.scanned_clean IS NOT FALSE AND (
          a.owner_id = $2
          OR EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
                      WHERE m.attachment_id = a.id AND m.deleted_for_everyone_at IS NULL
                        AND (c.patient_id = $2 OR c.doctor_id = $2)
                        AND NOT EXISTS (SELECT 1 FROM message_deleted_for_user du WHERE du.message_id = m.id AND du.user_id = $2))
          OR EXISTS (SELECT 1 FROM visits v WHERE v.id = a.visit_id AND (v.patient_id = $2 OR v.doctor_id = $2)))`,
      [id, req.user!.id],
    );
    if (!a) throw new HttpError(404, 'not_found', 'File not found');
    const file = path.resolve(config.uploadDir, a.storage_key);
    if (!file.startsWith(path.resolve(config.uploadDir) + path.sep) || !fs.existsSync(file)) {
      throw new HttpError(404, 'not_found', 'File not found');
    }
    res.setHeader('Content-Type', a.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (ALLOWED_MIME[a.mime_type] === 'document') res.setHeader('Content-Disposition', 'attachment');
    fs.createReadStream(file).pipe(res);
  }),
);
