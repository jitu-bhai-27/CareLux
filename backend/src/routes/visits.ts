import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { audit } from '../audit';
import { requireAuth, requireRole } from '../auth/middleware';
import { q, q1 } from '../db/pool';
import { HttpError, wrap } from '../http';
import { escapeLike } from '../lib/sql';
import { pageSchema, uuid } from '../lib/schemas';

export const visitsRouter = Router();
visitsRouter.use(requireAuth, requireRole('patient'));

/**
 * Patients only ever see FINAL or AMENDED report versions. Drafts are never exposed.
 * The latest such version is the current one; earlier ones stay visible as history.
 */
const CURRENT_VERSION = `
  LEFT JOIN LATERAL (
    SELECT r.* FROM visit_report_versions r
     WHERE r.visit_id = v.id AND r.state IN ('final','amended')
     ORDER BY r.version DESC LIMIT 1) rv ON true`;

visitsRouter.get(
  '/',
  wrap(async (req, res) => {
    const p = pageSchema
      .extend({
        doctor_id: uuid.optional(),
        specialty_id: z.coerce.number().int().optional(),
        q: z.string().trim().max(100).optional(),
        has_prescription: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    const params: any[] = [req.user!.id];
    const where = [`v.patient_id = $1`, `rv.id IS NOT NULL`];
    const P = (v: unknown) => (params.push(v), `$${params.length}`);
    if (p.doctor_id) where.push(`v.doctor_id = ${P(p.doctor_id)}`);
    if (p.specialty_id) where.push(`d.primary_specialty_id = ${P(p.specialty_id)}`);
    if (p.has_prescription) where.push(`(jsonb_array_length(COALESCE(rv.prescription,'[]'::jsonb)) > 0) = ${P(p.has_prescription === 'true')}`);
    if (p.q) {
      const like = P(`%${escapeLike(p.q)}%`);
      where.push(`(rv.assessment ILIKE ${like} OR d.full_name ILIKE ${like} OR rv.prescription::text ILIKE ${like})`);
    }
    const rows = await q<any>(
      `SELECT v.id, v.booking_id, v.completed_at, d.user_id AS doctor_id, d.full_name AS doctor_name, s.name AS specialty,
              rv.state, rv.version, rv.assessment,
              jsonb_array_length(COALESCE(rv.prescription,'[]'::jsonb)) AS prescription_items,
              EXISTS (SELECT 1 FROM reviews r WHERE r.visit_id = v.id) AS reviewed,
              count(*) OVER() AS total
         FROM visits v
         JOIN doctors d ON d.user_id = v.doctor_id
         JOIN specialties s ON s.id = d.primary_specialty_id
         ${CURRENT_VERSION}
        WHERE ${where.join(' AND ')}
        ORDER BY COALESCE(v.completed_at, v.created_at) DESC, v.id
        LIMIT ${P(p.limit)} OFFSET ${P(p.offset)}`,
      params,
    );
    res.json({ total: rows[0] ? Number(rows[0].total) : 0, items: rows.map(({ total: _t, ...r }) => r) });
  }),
);

async function loadVisit(visitId: string, patientId: string) {
  const v = await q1<any>(
    `SELECT v.id, v.booking_id, v.arrived_at, v.started_at, v.completed_at, b.fee_snapshot, b.visit_address, b.chief_complaint,
            d.user_id AS doctor_id, d.full_name AS doctor_name, s.name AS specialty,
            a.qualification, a.registration_number, a.registration_council,
            pp.full_name AS patient_name, dep.full_name AS dependent_name,
            rv.id AS report_id, rv.version, rv.state, rv.history_text, rv.examination, rv.assessment, rv.treatment, rv.advice,
            rv.followup_plan, rv.followup_date, rv.tests_recommended, rv.prescription, rv.amend_reason, rv.signed_at
       FROM visits v
       JOIN bookings b ON b.id = v.booking_id
       JOIN doctors d ON d.user_id = v.doctor_id
       JOIN doctor_applications a ON a.id = d.application_id
       JOIN specialties s ON s.id = d.primary_specialty_id
       JOIN patient_profiles pp ON pp.user_id = v.patient_id
       LEFT JOIN dependents dep ON dep.id = b.dependent_id
       ${CURRENT_VERSION}
      WHERE v.id = $1 AND v.patient_id = $2`,
    [visitId, patientId],
  );
  // 404 for both "not yours" and "no final report yet": nothing about other people's records leaks.
  if (!v || !v.report_id) throw new HttpError(404, 'not_found', 'Report not found');
  return v;
}

visitsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const v = await loadVisit(id, req.user!.id);
    const versions = await q(
      `SELECT version, state, amend_reason, created_at, signed_at FROM visit_report_versions
        WHERE visit_id=$1 AND state IN ('final','amended') ORDER BY version DESC`,
      [id],
    );
    const attachments = await q(
      `SELECT id, mime_type, size_bytes, created_at FROM attachments WHERE visit_id=$1 AND scanned_clean IS NOT FALSE ORDER BY created_at`,
      [id],
    );
    await audit(req, 'record.view', 'visit', id);
    res.json({ ...v, versions, attachments });
  }),
);

visitsRouter.get(
  '/:id/prescription.pdf',
  wrap(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const v = await loadVisit(id, req.user!.id);
    await audit(req, 'record.export', 'visit', id, { format: 'pdf' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="carelux-report-${id.slice(0, 8)}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    doc.pipe(res);

    doc.fontSize(18).text('CareLux Visit Report', { align: 'left' });
    doc.moveDown(0.3).fontSize(9).fillColor('#555')
      .text(`Status: ${v.state === 'amended' ? `Amended (version ${v.version})` : 'Final'}   |   Visit ID: ${id}`);
    doc.fillColor('#000').moveDown();

    doc.fontSize(12).text(`Dr. ${v.doctor_name}`, { continued: false });
    doc.fontSize(10).text(`${v.qualification}  |  ${v.specialty}`);
    doc.text(`Registration: ${v.registration_number} (${v.registration_council})`);
    doc.moveDown(0.5);
    doc.text(`Patient: ${v.dependent_name ?? v.patient_name}`);
    doc.text(`Visit date: ${new Date(v.completed_at ?? v.started_at ?? v.signed_at).toLocaleDateString('en-IN')}`);
    doc.moveDown();

    const section = (title: string, text?: string | null) => {
      if (!text) return;
      doc.fontSize(11).font('Helvetica-Bold').text(title).font('Helvetica').fontSize(10).text(text).moveDown(0.6);
    };
    section('Complaint / history', v.history_text ?? v.chief_complaint);
    section('Examination', v.examination);
    section('Assessment', v.assessment);
    section('Treatment', v.treatment);

    const rx: any[] = v.prescription ?? [];
    if (rx.length) {
      doc.fontSize(11).font('Helvetica-Bold').text('Prescription').font('Helvetica').fontSize(10);
      rx.forEach((m, i) => {
        doc.text(`${i + 1}. ${m.medicine}  ${m.dose ?? ''}  ${m.route ?? ''}  ${m.frequency ?? ''}  ${m.duration ?? ''}`);
        if (m.instructions) doc.fillColor('#555').text(`   ${m.instructions}`).fillColor('#000');
      });
      doc.moveDown(0.6);
    }
    const tests: any[] = v.tests_recommended ?? [];
    if (tests.length) section('Tests recommended', tests.map((t) => (typeof t === 'string' ? t : t.name)).join(', '));
    section('Advice', v.advice);
    section('Follow-up', [v.followup_plan, v.followup_date ? `Recommended date: ${String(v.followup_date).slice(0, 10)}` : null].filter(Boolean).join('\n'));
    if (v.amend_reason) section('Reason for amendment', v.amend_reason);

    doc.moveDown().fontSize(8).fillColor('#777').text(
      'Issued through CareLux. This document does not carry a digital signature unless stated by the doctor. Verify the registration number with the issuing medical council.',
    );
    doc.end();
  }),
);
