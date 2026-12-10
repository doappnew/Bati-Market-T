const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');
const { query } = require('./db');
const L = require('./lib');
const art = require('./art');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'], scriptSrc: ["'self'", 'https://sdk.minepi.com'], connectSrc: ["'self'", 'https://*.minepi.com'],
      frameSrc: ["'self'", 'https://*.minepi.com'], frameAncestors: ["'self'", 'https://*.minepi.com', 'https://*.pinet.com'], objectSrc: ["'none'"] } },
    frameguard: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  }));
  app.use(compression());
  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  app.use(cookieParser());

  // Webhooks : publics, sans cookie ni protection CSRF — authentifiés par signature puis confirmés côté serveur.
  const payments = require('./services/payments');
  app.post('/api/payments/webhook/:provider', express.json({ limit: '200kb' }), express.urlencoded({ extended: true, limit: '200kb' }), L.wrap(async (req, res) => {
    const out = await payments.handleWebhook(req.params.provider, req);
    res.status(out.status).json({ ok: out.ok });
  }));

  app.use(express.json({ limit: '9mb' }));
  const limiter = rateLimit({ windowMs: 60 * 1000, limit: config.env === 'test' ? 100000 : 300, standardHeaders: true, legacyHeaders: false });
  app.use('/api', limiter);

  // Protection CSRF : les requêtes qui modifient des données doivent porter l'en-tête X-Requested-With
  // (un site tiers ne peut pas l'ajouter sans autorisation CORS) — en plus du cookie SameSite=Lax.
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.headers['x-requested-with'] !== 'BatiMarket' && !(req.headers.authorization || '').startsWith('Bearer ')) return next(new L.HttpError(403, 'Requête non autorisée', 'csrf'));
    next();
  });
  app.use('/api', L.loadUser);

  app.get('/api/health', L.wrap(async (_req, res) => { await query('SELECT 1'); res.json({ ok: true, time: new Date().toISOString() }); }));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/pi', require('./routes/pi'));
  app.use('/api', require('./routes/services'));
  app.use('/api', require('./routes/catalog'));
  app.use('/api', require('./routes/shop'));
  app.use('/api/admin', require('./routes/admin'));

  // Suivi public d'une livraison par code (sans données personnelles)
  app.get('/api/track/:code', L.wrap(async (req, res) => {
    const { rows: [d] } = await query(`SELECT d.id,d.status,d.scheduled_for,d.tracking_code,o.number, o.ship_snapshot->>'city' AS city FROM deliveries d JOIN orders o ON o.id=d.order_id WHERE d.tracking_code=$1`, [String(req.params.code).toUpperCase()]);
    if (!d) throw L.notFound('Code de suivi inconnu');
    const { rows: events } = await query('SELECT status,note,created_at FROM delivery_events WHERE delivery_id=$1 ORDER BY id', [d.id]);
    res.json({ delivery: d, events });
  }));

  // Images : base de données (téléversements) + visuels générés
  app.get('/media/:id', L.wrap(async (req, res) => {
    const { rows: [m] } = await query('SELECT mime,data FROM media WHERE id=$1', [Number(req.params.id) || 0]);
    if (!m) throw L.notFound();
    res.set({ 'Content-Type': m.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(m.data);
  }));
  app.get('/img/:root/:name.svg', (req, res) => {
    const label = req.query.t ? String(req.query.t).slice(0, 60) : '';
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(art.svg(req.params.root, label, { withLabel: !!label }));
  });

  // Vérification de domaine Pi Network (clé fournie par le Developer Portal)
  app.get('/validation-key.txt', (_req, res) => {
    if (!config.payments.pi.validationKey) return res.status(404).type('text/plain').send('Clé de validation non configurée');
    res.type('text/plain').send(config.payments.pi.validationKey);
  });

  // Front-end compilé (production)
  const dist = path.join(__dirname, '..', '..', 'web', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { maxAge: '1h', index: false }));
    app.get(/^\/(?!api|media|img).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use('/api', (_req, _res, next) => next(L.notFound('Route inconnue')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Fichier trop volumineux' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide' });
    if (err instanceof L.HttpError) return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err.code === '23514' || err.code === '23505') return res.status(409).json({ error: 'Opération en conflit avec l\'état actuel des données', code: 'conflict' });
    console.error('[erreur]', err);
    res.status(500).json({ error: 'Erreur interne. Réessayez ou contactez le support.' });
  });
  return app;
}
module.exports = { createApp };
