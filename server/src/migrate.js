const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const dir = path.join(__dirname, '..', 'migrations');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
    for (const f of files) {
      const { rowCount } = await client.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f]);
      if (rowCount) continue;
      await client.query('BEGIN');
      try {
        await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await client.query('COMMIT');
        console.log('migration appliquée :', f);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${f} échouée : ${e.message}`);
      }
    }
    await client.query('ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY');
  } finally {
    client.release();
  }
}

module.exports = { migrate };
if (require.main === module) migrate().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
