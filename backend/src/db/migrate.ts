import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { config } from '../config';

export async function migrate(databaseUrl = config.databaseUrl): Promise<string[]> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const applied: string[] = [];
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const dir = path.join(__dirname, '..', '..', 'migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      const done = await pool.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f]);
      if (done.rowCount) continue;
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(sql);
        await c.query('INSERT INTO schema_migrations(name) VALUES($1)', [f]);
        await c.query('COMMIT');
        applied.push(f);
      } catch (e) {
        await c.query('ROLLBACK');
        throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      } finally {
        c.release();
      }
    }
  } finally {
    await pool.end();
  }
  return applied;
}

if (require.main === module) {
  migrate().then((a) => {
    console.log(a.length ? `Applied: ${a.join(', ')}` : 'Database is up to date');
  }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
