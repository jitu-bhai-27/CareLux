import { beforeAll, describe, expect, it } from 'vitest';
import { api, auth, createDoctor, createVisit, loginPatient, q, q1, Session } from './helpers';

describe('medical records', () => {
  let p: Session, stranger: Session;
  let doc: { id: string };

  beforeAll(async () => {
    p = await loginPatient('Record Owner');
    stranger = await loginPatient('Not The Owner');
    doc = await createDoctor({ name: 'Dr Records' });
  });

  it('shows only final/amended reports, never drafts', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [{ state: 'draft', assessment: 'DRAFT SECRET' }]);
    expect((await api().get(`/visits/${visitId}`).set(auth(p))).status).toBe(404);
    const list = await api().get('/visits').set(auth(p));
    expect(JSON.stringify(list.body)).not.toContain('DRAFT SECRET');
  });

  it('shows the latest signed version and keeps earlier versions as history', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [
      { state: 'final', assessment: 'Viral fever' },
      { state: 'amended', assessment: 'Dengue (confirmed by test)', amend_reason: 'Lab result received' },
      { state: 'draft', assessment: 'UNSIGNED EDIT IN PROGRESS' },
    ]);
    const r = await api().get(`/visits/${visitId}`).set(auth(p));
    expect(r.status).toBe(200);
    expect(r.body.assessment).toBe('Dengue (confirmed by test)');
    expect(r.body.state).toBe('amended');
    expect(r.body.amend_reason).toBe('Lab result received');
    expect(r.body.versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect(JSON.stringify(r.body)).not.toContain('UNSIGNED EDIT');
    expect(r.body.registration_number).toBeDefined();
    expect(r.body.prescription[0].medicine).toBe('Paracetamol 500mg');
  });

  it('hides another patient\'s record behind a plain 404', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'Private' }]);
    expect((await api().get(`/visits/${visitId}`).set(auth(stranger))).status).toBe(404);
    expect((await api().get(`/visits/${visitId}/prescription.pdf`).set(auth(stranger))).status).toBe(404);
    expect((await api().get('/visits').set(auth(stranger))).body.items).toHaveLength(0);
  });

  it('lets no patient edit a clinical record (no write route exists)', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'Locked' }]);
    for (const method of ['put', 'patch', 'delete'] as const) {
      const r = await api()[method](`/visits/${visitId}`).set(auth(p)).send({ assessment: 'hacked' });
      expect([404, 405]).toContain(r.status);
    }
  });

  it('database refuses to modify or delete a finalised report version', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'Immutable' }]);
    await expect(q(`UPDATE visit_report_versions SET assessment='x' WHERE visit_id=$1`, [visitId])).rejects.toThrow(/cannot be modified/);
    await expect(q(`DELETE FROM visit_report_versions WHERE visit_id=$1`, [visitId])).rejects.toThrow(/cannot be deleted/);
    // a draft may still be edited and signed
    const d = await createVisit(p.id, doc.id, [{ state: 'draft', assessment: 'wip' }]);
    await q(`UPDATE visit_report_versions SET assessment='wip2' WHERE visit_id=$1`, [d.visitId]);
    await q(`UPDATE visit_report_versions SET state='final', signed_at=now() WHERE visit_id=$1`, [d.visitId]);
    await expect(q(`UPDATE visit_report_versions SET assessment='after sign' WHERE visit_id=$1`, [d.visitId])).rejects.toThrow();
  });

  it('audit log is append-only', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'Audited' }]);
    await api().get(`/visits/${visitId}`).set(auth(p));
    const row = await q1(`SELECT id FROM audit_events WHERE action='record.view' AND object_id=$1`, [visitId]);
    expect(row).not.toBeNull();
    await expect(q(`UPDATE audit_events SET action='x' WHERE id=$1`, [row.id])).rejects.toThrow(/append-only/);
    await expect(q(`DELETE FROM audit_events WHERE id=$1`, [row.id])).rejects.toThrow(/append-only/);
  });

  it('filters history by doctor, text and prescription', async () => {
    const owner = await loginPatient('History Person');
    const d1 = await createDoctor({ name: 'Dr One' });
    const d2 = await createDoctor({ name: 'Dr Two' });
    await createVisit(owner.id, d1.id, [{ state: 'final', assessment: 'Migraine' }]);
    await createVisit(owner.id, d2.id, [{ state: 'final', assessment: 'Sprained ankle' }]);
    expect((await api().get('/visits').set(auth(owner))).body.total).toBe(2);
    expect((await api().get(`/visits?doctor_id=${d1.id}`).set(auth(owner))).body.items).toHaveLength(1);
    expect((await api().get('/visits?q=ankle').set(auth(owner))).body.items[0].assessment).toBe('Sprained ankle');
    expect((await api().get('/visits?q=paracetamol').set(auth(owner))).body.total).toBe(2);
    expect((await api().get('/visits?has_prescription=false').set(auth(owner))).body.items).toHaveLength(0);
  });

  it('exports a PDF, records the export, and sends no-store headers', async () => {
    const { visitId } = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'Seasonal flu' }]);
    const r = await api().get(`/visits/${visitId}/prescription.pdf`).set(auth(p)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['cache-control']).toBe('no-store');
    expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect(await q(`SELECT 1 FROM audit_events WHERE action='record.export' AND object_id=$1`, [visitId])).toHaveLength(1);
  });
});

describe('reviews', () => {
  it('only the patient of a completed visit can review, once, and ratings are recalculated', async () => {
    const p = await loginPatient('Reviewer A');
    const other = await loginPatient('Reviewer B');
    const doc = await createDoctor({ name: 'Dr Reviewed' });
    const v1 = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'a' }]);
    const v2 = await createVisit(other.id, doc.id, [{ state: 'final', assessment: 'b' }]);

    // not your visit
    expect((await api().post(`/visits/${v1.visitId}/review`).set(auth(other)).send({ rating: 5 })).status).toBe(404);
    expect((await api().post(`/visits/${v1.visitId}/review`).set(auth(p)).send({ rating: 6 })).status).toBe(400);
    const ok = await api().post(`/visits/${v1.visitId}/review`).set(auth(p)).send({ rating: 5, communication: 5, body: 'Very kind and clear.' });
    expect(ok.status).toBe(201);
    expect((await api().post(`/visits/${v1.visitId}/review`).set(auth(p)).send({ rating: 1 })).body.error.code).toBe('already_reviewed');
    await api().post(`/visits/${v2.visitId}/review`).set(auth(other)).send({ rating: 2, body: 'Late arrival.' });

    const d = await q1(`SELECT rating_avg, rating_count FROM doctors WHERE user_id=$1`, [doc.id]);
    expect(Number(d.rating_avg)).toBe(3.5);
    expect(d.rating_count).toBe(2);

    const list = await api().get(`/doctors/${doc.id}/reviews`).set(auth(p));
    expect(list.body.total).toBe(2);
    // negative reviews are shown; reviewer shown as first name + initial only; marked verified
    const neg = list.body.items.find((r: any) => r.rating === 2);
    expect(neg.body).toBe('Late arrival.');
    expect(neg.verified_visit).toBe(true);
    expect(neg.reviewer).toMatch(/^Reviewer B$|^Reviewer B\.$|^Reviewer B/);
    expect(list.body.items.every((r: any) => !('patient_id' in r))).toBe(true);
    const profile = await api().get(`/doctors/${doc.id}`).set(auth(p));
    expect(profile.body.rating_distribution).toMatchObject({ '5': 1, '2': 1 });
  });

  it('cannot review an incomplete or old visit', async () => {
    const p = await loginPatient('Reviewer C');
    const doc = await createDoctor();
    const v = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'a' }]);
    await q(`UPDATE bookings SET status='cancelled_by_doctor' WHERE id=$1`, [v.bookingId]);
    expect((await api().post(`/visits/${v.visitId}/review`).set(auth(p)).send({ rating: 4 })).body.error.code).toBe('visit_not_completed');
    const old = await createVisit(p.id, doc.id, [{ state: 'final', assessment: 'old' }], { completedDaysAgo: 90 });
    expect((await api().post(`/visits/${old.visitId}/review`).set(auth(p)).send({ rating: 4 })).body.error.code).toBe('review_window_closed');
  });
});

describe('notifications', () => {
  it('lists, counts unread and marks read for the owner only', async () => {
    const p = await loginPatient('Notified');
    await q(`INSERT INTO notifications (user_id, type, title, deep_link) VALUES ($1,'x','One','carelux://a'),($1,'x','Two','carelux://b')`, [p.id]);
    const other = await loginPatient('Not Notified');
    const list = await api().get('/notifications').set(auth(p));
    expect(list.body.unread).toBe(2);
    expect((await api().get('/notifications').set(auth(other))).body.items).toHaveLength(0);
    await api().post('/notifications/read').set(auth(other)).send({});
    expect((await api().get('/notifications').set(auth(p))).body.unread).toBe(2);
    await api().post('/notifications/read').set(auth(p)).send({ ids: [list.body.items[0].id] });
    expect((await api().get('/notifications').set(auth(p))).body.unread).toBe(1);
  });
});
