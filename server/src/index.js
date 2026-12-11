const config = require('./config');
const { createApp } = require('./app');
const { migrate } = require('./migrate');
const { pool } = require('./db');
const orders = require('./services/orders');

(async () => {
  await migrate();
  // Premier démarrage : entrepôts, vendeur « plateforme » et compte administrateur (si ADMIN_EMAIL / ADMIN_PASSWORD sont définis)
  const { seedBase, seedAdmin } = require('../scripts/seed');
  await seedBase();
  if (process.env.SEED_STARTER !== 'false') { const st = require('../scripts/starter'); await st.seedStarter(); await st.seedExtras(); }
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) await seedAdmin(process.env.ADMIN_EMAIL.toLowerCase(), process.env.ADMIN_PASSWORD);
  const app = createApp();
  const server = app.listen(config.port, () => console.log(`BATI MARKET API sur le port ${config.port} (${config.env})`));
  // Libère le stock des commandes jamais payées (24 h)
  const timer = setInterval(() => orders.expireUnpaid().then(n => n && console.log(`${n} commande(s) expirée(s)`)).catch(e => console.error('[expiration]', e.message)), 15 * 60 * 1000);
  const stop = () => { clearInterval(timer); server.close(() => pool.end().then(() => process.exit(0))); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
})().catch(e => { console.error(e); process.exit(1); });
