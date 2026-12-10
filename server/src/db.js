const { Pool, types } = require('pg');
const config = require('./config');

// BIGINT -> Number (les montants FCFA restent très inférieurs à 2^53)
types.setTypeParser(20, v => (v === null ? null : Number(v)));
types.setTypeParser(1700, v => (v === null ? null : Number(v)));

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.dbSsl ? { rejectUnauthorized: false } : false,
  max: Number(process.env.DB_POOL_MAX || 10),
});

const query = (text, params) => pool.query(text, params);

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, tx };
