import crypto from 'crypto';
import request from 'supertest';
import { buildApp } from '../src/app';
import { signAccess } from '../src/auth/tokens';
import { pool, q, q1 } from '../src/db/pool';

export const app = buildApp();
export const api = () => request(app);

let phoneSeq = 0;
export const newPhone = () => `98${String(10000000 + ++phoneSeq + Math.floor(Math.random() * 1000) * 10000).slice(0, 8)}`;

export interface Session { token: string; refresh: string; id: string; phone: string }

export async function loginPatient(name = 'Test Patient', phone = newPhone()): Promise<Session> {
  const r1 = await api().post('/auth/otp/request').send({ phone });
  const r2 = await api().post('/auth/otp/verify').send({ phone, code: r1.body.dev_otp, device: { name: 'test', platform: 'android' } });
  if (r2.status !== 200) throw new Error(`login failed ${r2.status} ${JSON.stringify(r2.body)}`);
  const me = await api().get('/me').set('authorization', `Bearer ${r2.body.access_token}`);
  if (name) {
    await api().put('/me').set('authorization', `Bearer ${r2.body.access_token}`).send({ full_name: name });
  }
  return { token: r2.body.access_token, refresh: r2.body.refresh_token, id: me.body.id, phone };
}

export const auth = (s: { token: string }) => ({ authorization: `Bearer ${s.token}` });

export async function specialtyId(name: string): Promise<number> {
  return (await q1<{ id: number }>(`SELECT id FROM specialties WHERE name=$1`, [name]))!.id;
}

export interface DocOpts {
  name?: string; specialty?: string; lat?: number; lng?: number; pin?: string; radius?: number;
  listed?: boolean; home?: number; cons?: number; followup?: number | null; exp?: number; rating?: number;
  languages?: string[]; schedule?: boolean; areas?: boolean; accepting?: boolean; tz?: string;
}

let docSeq = 0;
export async function createDoctor(o: DocOpts = {}): Promise<{ id: string; token: string }> {
  const n = ++docSeq;
  const spec = await specialtyId(o.specialty ?? 'General Physician');
  const email = `doc${n}-${crypto.randomUUID().slice(0, 6)}@test.invalid`;
  const u = (await q1<{ id: string }>(`INSERT INTO users (role, email) VALUES ('doctor',$1) RETURNING id`, [email]))!.id;
  const app_ = (await q1<{ id: string }>(
    `INSERT INTO doctor_applications (user_id, full_name, email, phone, qualification, registration_number, registration_council, specialty_id, status)
     VALUES ($1,$2,$3,$4,'MBBS',$5,'Test Council',$6,'approved') RETURNING id`,
    [u, o.name ?? `Dr Test ${n}`, email, `+9100000${String(n).padStart(5, '0')}`, `REG-${n}-${crypto.randomUUID().slice(0, 4)}`, spec],
  ))!.id;
  await q(
    `INSERT INTO doctors (user_id, platform_doctor_id, application_id, full_name, years_experience, languages, primary_specialty_id,
                          clinic_name, clinic_address, clinic_lat, clinic_lng, listed, rating_avg, rating_count, accepting_bookings, timezone)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'Test Clinic','Test Address',$8,$9,$10,$11,$12,$13,$14)`,
    [u, `CLX-T-${n}-${crypto.randomUUID().slice(0, 4)}`, app_, o.name ?? `Dr Test ${n}`, o.exp ?? 10, o.languages ?? ['English', 'Hindi'], spec,
     o.lat ?? 28.6315, o.lng ?? 77.2167, o.listed ?? true, o.rating ?? 0, o.rating ? 5 : 0, o.accepting ?? true, o.tz ?? 'Asia/Kolkata'],
  );
  await q(`INSERT INTO fee_schedules (doctor_id, consultation_fee, home_visit_fee, followup_fee, extra_charges_note) VALUES ($1,$2,$3,$4,'Medicines extra')`,
    [u, o.cons ?? 50000, o.home ?? 80000, o.followup === undefined ? 30000 : o.followup]);
  if (o.areas !== false) {
    await q(`INSERT INTO doctor_service_areas (doctor_id, city, pin_code, radius_km, center_lat, center_lng) VALUES ($1,'New Delhi',$2,$3,$4,$5)`,
      [u, o.pin ?? '110001', o.radius ?? 8, o.lat ?? 28.6315, o.lng ?? 77.2167]);
  }
  if (o.schedule !== false) {
    for (let wd = 0; wd <= 6; wd++) {
      await q(`INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time, slot_minutes) VALUES ($1,$2,'00:00','23:59:59',30)`, [u, wd]);
    }
  }
  return { id: u, token: await tokenFor(u, 'doctor') };
}

/** Creates a device session for any user and returns a valid access token (doctor/admin login is Phase 2/3). */
export async function tokenFor(userId: string, role: 'patient' | 'doctor' | 'admin'): Promise<string> {
  const s = (await q1<{ id: string }>(
    `INSERT INTO device_sessions (user_id, refresh_token_hash, expires_at) VALUES ($1,'x', now() + interval '1 day') RETURNING id`, [userId],
  ))!.id;
  return signAccess(userId, role, s);
}

/** 11:00 IST, `days` from now. Slot-aligned and inside the test doctors' all-day schedule. */
export function slotIso(days = 2, hourIst = 11, minute = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(0, hourIst * 60 + minute - 330, 0, 0); // IST = UTC+5:30
  return d.toISOString();
}

export const address = (o: Partial<{ pin_code: string; lat: number; lng: number }> = {}) => ({
  line1: '12 Test Street', city: 'New Delhi', pin_code: o.pin_code ?? '110001', lat: o.lat ?? 28.632, lng: o.lng ?? 77.218,
});

export function bookingBody(doctorId: string, extra: Record<string, unknown> = {}) {
  return {
    doctor_id: doctorId, service_type: 'home_visit', scheduled_at: slotIso(), address: address(),
    chief_complaint: 'Fever since two days', emergency_screen_passed: true, ...extra,
  };
}

export async function book(patient: Session, doctorId: string, extra: Record<string, unknown> = {}, key = crypto.randomUUID()) {
  return api().post('/bookings').set(auth(patient)).set('idempotency-key', key).send(bookingBody(doctorId, extra));
}

/** Simulates what the Doctor app (Phase 2) will do: a completed visit with report versions. */
export async function createVisit(
  patientId: string, doctorId: string,
  versions: { state: 'draft' | 'final' | 'amended'; assessment: string; amend_reason?: string }[],
  opts: { completedDaysAgo?: number } = {},
) {
  const b = (await q1<{ id: string }>(
    `INSERT INTO bookings (patient_id, doctor_id, service_type, scheduled_at, visit_address, chief_complaint, fee_snapshot, status)
     VALUES ($1,$2,'home_visit', now() - interval '1 day', '{"line1":"x","city":"x","pin_code":"110001"}', 'cough', '{"amount_paise":80000}', 'completed') RETURNING id`,
    [patientId, doctorId],
  ))!.id;
  const v = (await q1<{ id: string }>(
    `INSERT INTO visits (booking_id, patient_id, doctor_id, completed_at) VALUES ($1,$2,$3, now() - make_interval(days => $4)) RETURNING id`,
    [b, patientId, doctorId, opts.completedDaysAgo ?? 1],
  ))!.id;
  let version = 0;
  for (const r of versions) {
    version++;
    await q(
      `INSERT INTO visit_report_versions (visit_id, version, state, assessment, examination, treatment, advice, prescription, amend_reason, author_id, signed_at)
       VALUES ($1,$2,$3,$4,'Chest clear','Rest and fluids','Review in 3 days',$5,$6,$7, $8)`,
      [v, version, r.state, r.assessment,
       JSON.stringify([{ medicine: 'Paracetamol 500mg', dose: '1 tab', frequency: 'twice daily', duration: '3 days', route: 'oral' }]),
       r.amend_reason ?? null, doctorId, r.state === 'draft' ? null : new Date()],
    );
  }
  return { bookingId: b, visitId: v };
}

export { pool, q, q1 };
