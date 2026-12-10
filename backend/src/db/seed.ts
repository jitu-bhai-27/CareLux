import { Pool } from 'pg';
import { config, isProd } from '../config';
import { PROBLEMS, SPECIALTY_GROUPS } from './seed-data';

/** Idempotent: safe to run repeatedly. */
export async function seedCatalog(pool: Pool) {
  for (const [group, items] of Object.entries(SPECIALTY_GROUPS)) {
    let g = await pool.query(`SELECT id FROM specialties WHERE name=$1 AND parent_id IS NULL`, [group]);
    if (!g.rowCount) g = await pool.query(`INSERT INTO specialties (name, home_visit_eligible) VALUES ($1,false) RETURNING id`, [group]);
    const parentId = g.rows[0].id;
    for (const [name, homeVisit] of items) {
      const ex = await pool.query(`SELECT id FROM specialties WHERE name=$1`, [name]);
      if (!ex.rowCount) await pool.query(`INSERT INTO specialties (parent_id, name, home_visit_eligible) VALUES ($1,$2,$3)`, [parentId, name, homeVisit]);
    }
  }
  for (const p of PROBLEMS) {
    const ex = await pool.query(`SELECT id FROM problem_categories WHERE name=$1`, [p.name]);
    const spec = p.specialty ? await pool.query(`SELECT id FROM specialties WHERE name=$1`, [p.specialty]) : null;
    if (p.specialty && !spec!.rowCount) throw new Error(`Unknown specialty in seed: ${p.specialty}`);
    const specId = spec ? spec.rows[0].id : null;
    if (ex.rowCount) {
      await pool.query(`UPDATE problem_categories SET specialty_id=$2, is_emergency=$3, keywords=$4, emergency_message=$5 WHERE id=$1`,
        [ex.rows[0].id, specId, !!p.emergency, p.keywords, p.message ?? null]);
    } else {
      await pool.query(`INSERT INTO problem_categories (name, specialty_id, is_emergency, keywords, emergency_message) VALUES ($1,$2,$3,$4,$5)`,
        [p.name, specId, !!p.emergency, p.keywords, p.message ?? null]);
    }
  }
}

/**
 * DEVELOPMENT ONLY: fictional doctors so the patient app has something to show.
 * They cannot log in (no password) and carry fake registration numbers. Never run in production.
 */
const DEMO = [
  { n: 'Demo Anita Sharma', spec: 'General Physician', lat: 28.6315, lng: 77.2167, pin: '110001', clinic: 'Demo Clinic, Connaught Place', exp: 14, langs: ['English', 'Hindi'], home: 80000, cons: 50000 },
  { n: 'Demo Rahul Verma', spec: 'Pediatrician', lat: 28.5245, lng: 77.2066, pin: '110017', clinic: 'Demo Child Care, Saket', exp: 9, langs: ['English', 'Hindi', 'Punjabi'], home: 100000, cons: 60000 },
  { n: 'Demo Meera Iyer', spec: 'Geriatrician', lat: 28.5677, lng: 77.2433, pin: '110024', clinic: 'Demo Senior Care, Lajpat Nagar', exp: 20, langs: ['English', 'Hindi', 'Tamil'], home: 120000, cons: 70000 },
  { n: 'Demo Sanjay Gupta', spec: 'Cardiologist', lat: 28.7495, lng: 77.0565, pin: '110085', clinic: 'Demo Heart Clinic, Rohini', exp: 17, langs: ['English', 'Hindi'], home: 150000, cons: 90000 },
  { n: 'Demo Pooja Malhotra', spec: 'Dermatologist', lat: 28.5921, lng: 77.046, pin: '110075', clinic: 'Demo Skin Clinic, Dwarka', exp: 7, langs: ['English', 'Hindi'], home: 90000, cons: 55000 },
  { n: 'Demo Imran Khan', spec: 'Endocrinologist', lat: 28.6519, lng: 77.1909, pin: '110005', clinic: 'Demo Diabetes Care, Karol Bagh', exp: 12, langs: ['English', 'Hindi', 'Urdu'], home: 110000, cons: 65000 },
];

export async function seedDemoDoctors(pool: Pool) {
  if (isProd) throw new Error('Refusing to seed demo doctors in production');
  await pool.query(`INSERT INTO subscription_plans (name, price, duration_months) SELECT 'Demo plan', 99900, 1 WHERE NOT EXISTS (SELECT 1 FROM subscription_plans)`);
  const plan = (await pool.query(`SELECT id FROM subscription_plans ORDER BY id LIMIT 1`)).rows[0].id;
  let i = 0;
  for (const d of DEMO) {
    i++;
    const email = `demo${i}@carelux.invalid`;
    if ((await pool.query(`SELECT 1 FROM users WHERE email=$1`, [email])).rowCount) continue;
    const spec = (await pool.query(`SELECT id FROM specialties WHERE name=$1`, [d.spec])).rows[0].id;
    const u = (await pool.query(`INSERT INTO users (role, email) VALUES ('doctor',$1) RETURNING id`, [email])).rows[0].id;
    const app = (await pool.query(
      `INSERT INTO doctor_applications (user_id, full_name, email, phone, qualification, registration_number, registration_council, specialty_id, years_experience, status, reviewed_at)
       VALUES ($1,$2,$3,$4,'MBBS (demo)',$5,'Demo Medical Council',$6,$7,'approved', now()) RETURNING id`,
      [u, d.n, email, `+9100000000${i}`, `DEMO-${1000 + i}`, spec, d.exp])).rows[0].id;
    await pool.query(
      `INSERT INTO doctors (user_id, platform_doctor_id, application_id, full_name, bio, years_experience, languages, primary_specialty_id,
                            clinic_name, clinic_address, clinic_lat, clinic_lng, listed, rating_avg, rating_count)
       VALUES ($1,$2,$3,$4,'DEMO PROFILE - fictional doctor for development only.',$5,$6,$7,$8,$9,$10,$11,true,0,0)`,
      [u, `CLX-DEMO-${i}`, app, d.n, d.exp, d.langs, spec, d.clinic, d.clinic, d.lat, d.lng]);
    await pool.query(`INSERT INTO fee_schedules (doctor_id, consultation_fee, home_visit_fee, followup_fee, extra_charges_note) VALUES ($1,$2,$3,$4,'Medicines and tests are charged separately.')`, [u, d.cons, d.home, Math.round(d.cons * 0.6)]);
    await pool.query(`INSERT INTO doctor_service_areas (doctor_id, city, pin_code, radius_km, center_lat, center_lng) VALUES ($1,'New Delhi',$2,8,$3,$4)`, [u, d.pin, d.lat, d.lng]);
    for (const wd of [1, 2, 3, 4, 5, 6]) {
      await pool.query(`INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time, slot_minutes) VALUES ($1,$2,'10:00','18:00',30)`, [u, wd]);
    }
    await pool.query(`INSERT INTO subscriptions (doctor_id, plan_id, status, starts_at, ends_at, source) VALUES ($1,$2,'active', now(), now() + interval '365 days','admin_grant')`, [u, plan]);
  }
}

if (require.main === module) {
  const pool = new Pool({ connectionString: config.databaseUrl });
  (async () => {
    await seedCatalog(pool);
    if (process.argv.includes('--demo')) await seedDemoDoctors(pool);
    console.log('Seed complete');
  })()
    .catch((e) => { console.error(e.message); process.exit(1); })
    .finally(() => pool.end());
}
