import { beforeAll, describe, expect, it } from 'vitest';
import { api, auth, book, createDoctor, loginPatient, q, Session, slotIso, specialtyId } from './helpers';

// Patient stands at Connaught Place, Delhi.
const HERE = { lat: 28.6315, lng: 77.2167 };

describe('doctor search', () => {
  let p: Session;
  let near: { id: string }, far: { id: string }, unlisted: { id: string }, pedia: { id: string }, noSchedule: { id: string }, noArea: { id: string };

  beforeAll(async () => {
    p = await loginPatient();
    // wipe doctors from other test files so ordering assertions are deterministic
    await q(`UPDATE doctors SET listed=false`);
    near = await createDoctor({ name: 'Dr Near', lat: 28.64, lng: 77.22, pin: '110001', home: 70000, rating: 4.8, exp: 5, languages: ['English'] });
    far = await createDoctor({ name: 'Dr Far', lat: 28.75, lng: 77.05, pin: '110085', home: 150000, rating: 4.2, exp: 25, languages: ['English', 'Tamil'] });
    unlisted = await createDoctor({ name: 'Dr Unlisted', listed: false });
    pedia = await createDoctor({ name: 'Dr Child', specialty: 'Pediatrician', lat: 28.633, lng: 77.218, pin: '110001', home: 90000 });
    noSchedule = await createDoctor({ name: 'Dr NoSchedule', schedule: false, lat: 28.635, lng: 77.219 });
    noArea = await createDoctor({ name: 'Dr NoArea', areas: false, lat: 28.636, lng: 77.22 });
  });

  const search = (qs: string) => api().get(`/doctors?${qs}`).set(auth(p));
  const names = (r: any) => r.body.items.map((d: any) => d.full_name);

  it('lists only verified, subscribed (listed) doctors', async () => {
    const r = await search('');
    expect(r.status).toBe(200);
    expect(names(r)).not.toContain('Dr Unlisted');
    expect(names(r)).toContain('Dr Near');
  });

  it('sorts nearest first when location is given and reports clinic distance', async () => {
    const r = await search(`lat=${HERE.lat}&lng=${HERE.lng}`);
    expect(r.body.sort).toBe('nearest');
    const order = names(r);
    expect(order.indexOf('Dr Child')).toBeLessThan(order.indexOf('Dr Near'));
    expect(order.indexOf('Dr Near')).toBeLessThan(order.indexOf('Dr Far'));
    const child = r.body.items.find((d: any) => d.full_name === 'Dr Child');
    expect(child.distance_km).toBeGreaterThan(0);
    expect(child.distance_km).toBeLessThan(1);
    const dist = r.body.items.map((d: any) => d.distance_km);
    expect([...dist].sort((a, b) => a - b)).toEqual(dist);
  });

  it('still works without location (no GPS) and uses rating order', async () => {
    const r = await search('');
    expect(r.body.sort).toBe('rating');
    expect(r.body.items.find((d: any) => d.full_name === 'Dr Near').distance_km).toBeNull();
  });

  it('supports farthest-first, fee and experience sorting', async () => {
    const far1 = names(await search(`lat=${HERE.lat}&lng=${HERE.lng}&sort=farthest`));
    expect(far1[0]).toBe('Dr Far');
    const cheap = names(await search('sort=fee_low'));
    expect(cheap.indexOf('Dr Near')).toBeLessThan(cheap.indexOf('Dr Far'));
    expect(names(await search('sort=experience'))[0]).toBe('Dr Far');
  });

  it('keeps clinic distance separate from home-visit coverage', async () => {
    const r = await search(`lat=${HERE.lat}&lng=${HERE.lng}&pin_code=110001`);
    const get = (n: string) => r.body.items.find((d: any) => d.full_name === n);
    expect(get('Dr Near').serves_your_location).toBe(true);
    expect(get('Dr Far').serves_your_location).toBe(false); // clinic exists but does not visit here
    expect(get('Dr NoArea').serves_your_location).toBe(false);
    const only = names(await search(`lat=${HERE.lat}&lng=${HERE.lng}&serves_location=true`));
    expect(only).toContain('Dr Near');
    expect(only).not.toContain('Dr Far');
  });

  it('filters by specialty, language, rating, fee, experience and home visits', async () => {
    const ped = await specialtyId('Pediatrician');
    expect(names(await search(`specialty_id=${ped}`))).toEqual(['Dr Child']);
    expect(names(await search('language=tamil'))).toEqual(['Dr Far']);
    expect(names(await search('min_rating=4.5'))).toEqual(['Dr Near']);
    expect(names(await search('max_fee=80000'))).toContain('Dr Near');
    expect(names(await search('max_fee=80000'))).not.toContain('Dr Far');
    expect(names(await search('min_experience=20'))).toEqual(['Dr Far']);
    expect(names(await search('home_visit=true'))).toContain('Dr Near');
  });

  it('searches by name, specialty text and registration number', async () => {
    expect(names(await search('q=near'))).toEqual(['Dr Near']);
    expect(names(await search('q=pediatric'))).toEqual(['Dr Child']);
    const reg = await q(`SELECT a.registration_number r FROM doctors d JOIN doctor_applications a ON a.id=d.application_id WHERE d.user_id=$1`, [far.id]);
    expect(names(await search(`q=${encodeURIComponent(reg[0].r)}`))).toEqual(['Dr Far']);
  });

  it('treats % and _ in the search box literally', async () => {
    expect((await search('q=%25')).body.items).toHaveLength(0);
  });

  it('says "not confirmed" when a doctor has no schedule, and open when it does', async () => {
    const r = await search('');
    expect(r.body.items.find((d: any) => d.full_name === 'Dr NoSchedule').availability).toBe('not_confirmed');
    expect(r.body.items.find((d: any) => d.full_name === 'Dr Near').availability).toBe('open');
    expect(names(await search('open_now=true'))).not.toContain('Dr NoSchedule');
  });

  it('respects a schedule exception (holiday) and paused bookings', async () => {
    const d = await createDoctor({ name: 'Dr Holiday', lat: 28.6316, lng: 77.2168 });
    await q(`INSERT INTO schedule_exceptions (doctor_id, starts_at, ends_at, reason) VALUES ($1, now() - interval '1 hour', now() + interval '1 hour', 'leave')`, [d.id]);
    const found = (await search('')).body.items.find((x: any) => x.full_name === 'Dr Holiday');
    expect(found.availability).toBe('closed');
    await q(`UPDATE doctors SET listed=false WHERE user_id=$1`, [d.id]);
  });

  it('paginates and reports the total', async () => {
    const r = await search('limit=2&offset=0');
    expect(r.body.items).toHaveLength(2);
    expect(r.body.total).toBeGreaterThanOrEqual(4);
    const r2 = await search('limit=2&offset=2');
    expect(r2.body.items[0].id).not.toBe(r.body.items[0].id);
    expect((await search('limit=500')).status).toBe(400);
  });

  it('rejects lat without lng', async () => {
    expect((await search('lat=28.6')).status).toBe(400);
  });

  it('never exposes private doctor contact data or service-area centres', async () => {
    const list = await search('');
    const raw = JSON.stringify(list.body);
    expect(raw).not.toMatch(/@test\.invalid/);
    expect(raw).not.toMatch(/\+9100000/);
    const prof = await api().get(`/doctors/${near.id}`).set(auth(p));
    expect(prof.status).toBe(200);
    expect(JSON.stringify(prof.body)).not.toMatch(/center_lat|center_lng|@test\.invalid|\+9100000/);
    expect(prof.body.registration_number).toMatch(/^REG-/);
    expect(prof.body.service_areas[0]).toEqual({ city: 'New Delhi', pin_code: '110001', radius_km: '8' });
    expect(prof.body.rating_distribution).toBeDefined();
  });

  it('hides unlisted doctors from profile, reviews and favorites', async () => {
    expect((await api().get(`/doctors/${unlisted.id}`).set(auth(p))).status).toBe(404);
    expect((await api().get(`/doctors/${unlisted.id}/reviews`).set(auth(p))).status).toBe(404);
    expect((await api().put(`/favorites/${unlisted.id}`).set(auth(p))).status).toBe(404);
  });

  it('manages favorites', async () => {
    expect((await api().put(`/favorites/${near.id}`).set(auth(p))).status).toBe(200);
    expect((await api().put(`/favorites/${near.id}`).set(auth(p))).status).toBe(200); // idempotent
    const list = await api().get('/favorites').set(auth(p));
    expect(list.body.items.map((d: any) => d.id)).toEqual([near.id]);
    expect((await api().get(`/doctors/${near.id}`).set(auth(p))).body.is_favorite).toBe(true);
    await api().delete(`/favorites/${near.id}`).set(auth(p));
    expect((await api().get('/favorites').set(auth(p))).body.items).toHaveLength(0);
  });

  it('keeps an unlisted favourite visible but marked unavailable', async () => {
    const d = await createDoctor({ name: 'Dr Later' });
    await api().put(`/favorites/${d.id}`).set(auth(p));
    await q(`UPDATE doctors SET listed=false WHERE user_id=$1`, [d.id]);
    const item = (await api().get('/favorites').set(auth(p))).body.items.find((x: any) => x.id === d.id);
    expect(item.availability).toBe('unavailable');
  });
});

describe('triage routing', () => {
  let p: Session;
  beforeAll(async () => { p = await loginPatient(); });

  it('flags emergencies instead of suggesting a home visit', async () => {
    for (const text of ['I have severe chest pain', 'meri mummy ko saans nahi aa rahi', 'father has slurred speech and face drooping', 'she is unconscious']) {
      const r = await api().post('/catalog/triage/route').set(auth(p)).send({ text });
      expect(r.body.emergency, text).toBe(true);
      expect(r.body.suggestions).toEqual([]);
      expect(r.body.emergency_message).toMatch(/112/);
    }
  });

  it('gives mental-health crisis resources for self-harm language', async () => {
    const r = await api().post('/catalog/triage/route').set(auth(p)).send({ text: 'I want to die' });
    expect(r.body.emergency).toBe(true);
    expect(r.body.emergency_message).toMatch(/14416/);
  });

  it('suggests a specialty for routine problems and never claims a diagnosis', async () => {
    const r = await api().post('/catalog/triage/route').set(auth(p)).send({ text: 'skin rash and itching on arms' });
    expect(r.body.emergency).toBe(false);
    expect(r.body.suggestions[0].specialty_name).toBe('Dermatologist');
    expect(r.body.disclaimer).toMatch(/not a diagnosis/);
  });

  it('falls back to a General Physician when nothing matches', async () => {
    const r = await api().post('/catalog/triage/route').set(auth(p)).send({ text: 'xyzzy plugh' });
    expect(r.body.suggestions[0].specialty_name).toBe('General Physician');
  });
});

describe('busy slots', () => {
  it('returns taken times without revealing who booked them, and hides unlisted doctors', async () => {
    const p = await loginPatient('Busy Booker');
    const viewer = await loginPatient('Busy Viewer');
    const d = await createDoctor();
    const slot = slotIso(3, 12);
    expect((await book(p, d.id, { scheduled_at: slot })).status).toBe(201);
    await q(`INSERT INTO schedule_exceptions (doctor_id, starts_at, ends_at) VALUES ($1, now() + interval '5 days', now() + interval '6 days')`, [d.id]);
    const r = await api().get(`/doctors/${d.id}/busy?days=14`).set(auth(viewer));
    expect(r.status).toBe(200);
    expect(r.body.booked.map((x: string) => new Date(x).toISOString())).toEqual([slot]);
    expect(r.body.blocked).toHaveLength(1);
    expect(JSON.stringify(r.body)).not.toContain(p.id);
    await q(`UPDATE doctors SET listed=false WHERE user_id=$1`, [d.id]);
    expect((await api().get(`/doctors/${d.id}/busy`).set(auth(viewer))).status).toBe(404);
  });
});
