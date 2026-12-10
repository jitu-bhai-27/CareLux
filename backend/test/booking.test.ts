import crypto from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { address, api, auth, book, bookingBody, createDoctor, loginPatient, q, q1, Session, slotIso } from './helpers';

describe('booking requests', () => {
  let p: Session;
  let doc: { id: string; token: string };

  beforeAll(async () => {
    p = await loginPatient('Booker One');
    doc = await createDoctor({ name: 'Dr Booking', home: 80000, cons: 50000, followup: 30000 });
  });

  it('creates a request with a frozen fee and a status history entry', async () => {
    const r = await book(p, doc.id);
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('requested');
    expect(r.body.fee_snapshot).toMatchObject({ amount_paise: 80000, service_type: 'home_visit', paid_to: 'doctor_directly' });
    expect(r.body.history).toHaveLength(1);
    expect(r.body.history[0]).toMatchObject({ status: 'requested', by: 'you' });
    // doctor fee changes later do not touch the confirmed price
    await q(`INSERT INTO fee_schedules (doctor_id, consultation_fee, home_visit_fee, effective_from) VALUES ($1, 1, 999999, now() + interval '1 second')`, [doc.id]);
    const again = await api().get(`/bookings/${r.body.id}`).set(auth(p));
    expect(again.body.fee_snapshot.amount_paise).toBe(80000);
    await q(`DELETE FROM fee_schedules WHERE home_visit_fee = 999999`);
  });

  it('notifies the doctor', async () => {
    const d2 = await createDoctor();
    await book(p, d2.id, { scheduled_at: slotIso(3) });
    const n = await q(`SELECT title, body FROM notifications WHERE user_id=$1`, [d2.id]);
    expect(n).toHaveLength(1);
    expect(n[0].body).toBeNull(); // nothing sensitive in the notification
  });

  it('is idempotent: a retry with the same key returns the same booking', async () => {
    const key = crypto.randomUUID();
    const body = bookingBody(doc.id, { scheduled_at: slotIso(4) });
    const a = await api().post('/bookings').set(auth(p)).set('idempotency-key', key).send(body);
    const b = await api().post('/bookings').set(auth(p)).set('idempotency-key', key).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect((await q(`SELECT 1 FROM bookings WHERE idempotency_key = $1`, [`${p.id}:${key}`]))).toHaveLength(1);
  });

  it('requires an idempotency key', async () => {
    const r = await api().post('/bookings').set(auth(p)).send(bookingBody(doc.id));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('idempotency_key_required');
  });

  it('refuses to proceed without the emergency screen', async () => {
    const r = await book(p, doc.id, { emergency_screen_passed: false });
    expect(r.status).toBe(400);
  });

  it('prevents double booking under concurrent requests (exactly one wins)', async () => {
    const d = await createDoctor({ name: 'Dr Race' });
    const people = await Promise.all([loginPatient('R1'), loginPatient('R2'), loginPatient('R3'), loginPatient('R4')]);
    const slot = slotIso(5, 14);
    const results = await Promise.all(people.map((s) => book(s, d.id, { scheduled_at: slot })));
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('slot_taken');
    expect(await q(`SELECT 1 FROM bookings WHERE doctor_id=$1 AND scheduled_at IS NOT NULL`, [d.id])).toHaveLength(1);
  });

  it('frees the slot again once the booking is cancelled', async () => {
    const d = await createDoctor();
    const slot = slotIso(6, 15);
    const first = await book(p, d.id, { scheduled_at: slot });
    expect(first.status).toBe(201);
    const other = await loginPatient('Other');
    expect((await book(other, d.id, { scheduled_at: slot })).status).toBe(409);
    expect((await api().post(`/bookings/${first.body.id}/cancel`).set(auth(p)).send({ reason: 'changed plans' })).status).toBe(200);
    expect((await book(other, d.id, { scheduled_at: slot })).status).toBe(201);
  });

  it('rejects slots in the past, too far ahead, off the grid and outside working hours', async () => {
    expect((await book(p, doc.id, { scheduled_at: new Date(Date.now() + 5 * 60000).toISOString() })).body.error.code).toBe('slot_in_past');
    expect((await book(p, doc.id, { scheduled_at: slotIso(120) })).body.error.code).toBe('slot_too_far');
    expect((await book(p, doc.id, { scheduled_at: slotIso(2, 11, 10) })).body.error.code).toBe('slot_not_available'); // not on a 30-min boundary

    const limited = await createDoctor();
    await q(`DELETE FROM doctor_schedules WHERE doctor_id=$1`, [limited.id]);
    await q(`INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time) SELECT $1, g, '10:00','12:00' FROM generate_series(0,6) g`, [limited.id]);
    expect((await book(p, limited.id, { scheduled_at: slotIso(2, 16) })).body.error.code).toBe('slot_not_available');
    expect((await book(p, limited.id, { scheduled_at: slotIso(2, 11) })).status).toBe(201);
  });

  it('respects the doctor timezone, not the server timezone', async () => {
    const d = await createDoctor({ tz: 'America/New_York' });
    await q(`DELETE FROM doctor_schedules WHERE doctor_id=$1`, [d.id]);
    await q(`INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time) SELECT $1, g, '09:00','10:00' FROM generate_series(0,6) g`, [d.id]);
    // 11:00 IST is ~00:30 in New York: closed there
    expect((await book(p, d.id, { scheduled_at: slotIso(2, 11) })).body.error.code).toBe('slot_not_available');
  });

  it('blocks a home visit outside the doctor service area even if the clinic is near', async () => {
    const r = await book(p, doc.id, { address: address({ pin_code: '560001', lat: 12.97, lng: 77.59 }) });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('outside_service_area');
    // a consultation does not need a home visit
    expect((await book(p, doc.id, { service_type: 'consultation', address: address({ pin_code: '560001', lat: 12.97, lng: 77.59 }), scheduled_at: slotIso(7) })).status).toBe(201);
  });

  it('rejects unavailable, unknown and unlisted doctors', async () => {
    const paused = await createDoctor({ accepting: false });
    expect((await book(p, paused.id)).body.error.code).toBe('doctor_unavailable');
    const unlisted = await createDoctor({ listed: false });
    expect((await book(p, unlisted.id)).status).toBe(404);
    expect((await book(p, crypto.randomUUID())).status).toBe(404);
  });

  it('rejects a service the doctor does not offer', async () => {
    const d = await createDoctor({ followup: null });
    expect((await book(p, d.id, { service_type: 'followup' })).body.error.code).toBe('service_not_offered');
  });

  it('immediate booking works only while the doctor is open', async () => {
    const open = await createDoctor();
    const r = await book(p, open.id, { is_immediate: true, scheduled_at: undefined });
    expect(r.status).toBe(201);
    expect(r.body.scheduled_at).toBeNull();
    const closed = await createDoctor({ schedule: false });
    expect((await book(p, closed.id, { is_immediate: true, scheduled_at: undefined })).body.error.code).toBe('doctor_not_available_now');
  });

  it('needs a completed profile and only your own family members', async () => {
    const blank = await loginPatient('');
    expect((await book(blank, doc.id)).body.error.code).toBe('profile_incomplete');
    const other = await loginPatient('Someone Else');
    const dep = await api().post('/me/dependents').set(auth(other)).send({ full_name: 'Their Kid' });
    expect((await book(p, doc.id, { dependent_id: dep.body.id, scheduled_at: slotIso(8) })).body.error.code).toBe('dependent_not_found');
    const mine = await api().post('/me/dependents').set(auth(p)).send({ full_name: 'My Mother' });
    const ok = await book(p, doc.id, { dependent_id: mine.body.id, scheduled_at: slotIso(9) });
    expect(ok.status).toBe(201);
    expect(ok.body.dependent_name).toBe('My Mother');
    // a dependent with appointments cannot be deleted
    expect((await api().delete(`/me/dependents/${mine.body.id}`).set(auth(p))).status).toBe(409);
  });

  it('shares history only when the patient opts in, and the grant can be revoked', async () => {
    const d = await createDoctor();
    await book(p, d.id, { scheduled_at: slotIso(10) });
    expect(await q(`SELECT 1 FROM access_grants WHERE patient_id=$1 AND doctor_id=$2`, [p.id, d.id])).toHaveLength(0);
    await book(p, d.id, { scheduled_at: slotIso(11), share_history: true });
    const grants = await api().get('/me/access-grants').set(auth(p));
    const g = grants.body.items.find((x: any) => x.doctor_id === d.id);
    expect(g).toBeDefined();
    expect(g.expires_at).not.toBeNull();
    expect((await api().delete(`/me/access-grants/${g.id}`).set(auth(p))).status).toBe(200);
    expect((await q1(`SELECT revoked_at FROM access_grants WHERE id=$1`, [g.id]))!.revoked_at).not.toBeNull();
    expect(await q(`SELECT 1 FROM audit_events WHERE action='consent.grant' AND actor_id=$1`, [p.id])).not.toHaveLength(0);
  });

  it('lists upcoming vs past and paginates', async () => {
    const s = await loginPatient('Lister');
    const d = await createDoctor();
    const a = await book(s, d.id, { scheduled_at: slotIso(12) });
    const b = await book(s, d.id, { scheduled_at: slotIso(13) });
    await api().post(`/bookings/${b.body.id}/cancel`).set(auth(s)).send({});
    const up = await api().get('/bookings?filter=upcoming').set(auth(s));
    expect(up.body.items.map((x: any) => x.id)).toEqual([a.body.id]);
    const past = await api().get('/bookings?filter=past').set(auth(s));
    expect(past.body.items.map((x: any) => x.id)).toEqual([b.body.id]);
    expect((await api().get('/bookings?filter=all&limit=1').set(auth(s))).body.total).toBe(2);
  });

  it('hides other patients\' bookings (404, not 403)', async () => {
    const mine = await book(p, doc.id, { scheduled_at: slotIso(14) });
    const stranger = await loginPatient('Stranger');
    expect((await api().get(`/bookings/${mine.body.id}`).set(auth(stranger))).status).toBe(404);
    expect((await api().post(`/bookings/${mine.body.id}/cancel`).set(auth(stranger)).send({})).status).toBe(404);
    expect((await api().get('/bookings').set(auth(stranger))).body.items).toHaveLength(0);
  });
});

describe('cancellation', () => {
  it('cancels a requested or accepted booking, records who did it and tells the doctor', async () => {
    const p = await loginPatient('Canceller');
    const d = await createDoctor();
    const b = await book(p, d.id, { scheduled_at: slotIso(20) });
    await q(`UPDATE bookings SET status='accepted' WHERE id=$1`, [b.body.id]);
    const r = await api().post(`/bookings/${b.body.id}/cancel`).set(auth(p)).send({ reason: 'Feeling better' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('cancelled_by_patient');
    expect(r.body.history.at(-1)).toMatchObject({ status: 'cancelled_by_patient', by: 'you', reason: 'Feeling better' });
    expect(await q(`SELECT 1 FROM notifications WHERE user_id=$1 AND type='booking_cancelled'`, [d.id])).toHaveLength(1);
  });

  it('cannot cancel once the doctor is on the way, or twice', async () => {
    const p = await loginPatient('Canceller2');
    const d = await createDoctor();
    const b = await book(p, d.id, { scheduled_at: slotIso(21) });
    await q(`UPDATE bookings SET status='en_route' WHERE id=$1`, [b.body.id]);
    expect((await api().post(`/bookings/${b.body.id}/cancel`).set(auth(p)).send({})).body.error.code).toBe('cannot_cancel');
    await q(`UPDATE bookings SET status='requested' WHERE id=$1`, [b.body.id]);
    expect((await api().post(`/bookings/${b.body.id}/cancel`).set(auth(p)).send({})).status).toBe(200);
    expect((await api().post(`/bookings/${b.body.id}/cancel`).set(auth(p)).send({})).status).toBe(409);
  });
});
