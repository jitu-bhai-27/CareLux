import { Pool } from 'pg';
import { migrate } from '../src/db/migrate';
import { seedCatalog } from '../src/db/seed';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@%2Ftmp:5433/carelux_test';
const adminUrl = url.replace(/\/carelux_test(\?|$)/, '/postgres$1');

export default async function setup() {
  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  await admin.query('DROP DATABASE IF EXISTS carelux_test WITH (FORCE)');
  await admin.query('CREATE DATABASE carelux_test');
  await admin.end();
  await migrate(url);
  const pool = new Pool({ connectionString: url, max: 1 });
  await seedCatalog(pool);
  await pool.end();
}
