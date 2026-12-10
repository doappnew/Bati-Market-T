const jwt = require('jsonwebtoken');
const { z } = require('zod');
const config = require('./config');
const { query } = require('./db');

class HttpError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status; this.code = code; this.details = details;
  }
}
const bad = (m, d) => new HttpError(400, m, 'bad_request', d);
const notFound = (m = 'Ressource introuvable') => new HttpError(404, m, 'not_found');
const forbidden = (m = 'Accès refusé') => new HttpError(403, m, 'forbidden');
const conflict = (m) => new HttpError(409, m, 'conflict');

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Validation serveur systématique (zod). Renvoie les données nettoyées.
function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const details = r.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }));
    throw new HttpError(400, 'Données invalides : ' + details.map(d => `${d.field} ${d.message}`).join('; '), 'validation', details);
  }
  return r.data;
}

// ── Authentification ──
const COOKIE = 'bm_token';
function signToken(user) {
  return jwt.sign({ sub: user.id, v: user.token_version }, config.jwtSecret, { expiresIn: config.jwtExpires });
}
function setAuthCookie(res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true, secure: config.isProd, sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000, path: '/',
  });
}
const clearAuthCookie = res => res.clearCookie(COOKIE, { path: '/' });

async function loadUser(req, _res, next) {
  try {
    let token = req.cookies && req.cookies[COOKIE];
    const h = req.headers.authorization;
    if (!token && h && h.startsWith('Bearer ')) token = h.slice(7);
    if (!token) return next();
    const payload = jwt.verify(token, config.jwtSecret);
    const { rows } = await query(
      'SELECT id,email,phone,full_name,role,company_name,pro_status,loyalty_points,referral_code,is_active,token_version,pi_uid,pi_username FROM users WHERE id=$1', [payload.sub]);
    const u = rows[0];
    if (u && u.is_active && u.token_version === payload.v) req.user = u;
  } catch { /* jeton invalide : requête anonyme */ }
  next();
}
const requireAuth = (req, _res, next) =>
  req.user ? next() : next(new HttpError(401, 'Connexion requise', 'unauthenticated'));

// Rôles & permissions
const PERMISSIONS = {
  admin: ['*'],
  manager: ['services', 'catalog', 'stock', 'orders', 'quotes', 'payments', 'deliveries', 'promotions', 'suppliers', 'stats', 'customers'],
  driver: ['deliveries_own'],
};
function can(user, perm) {
  const p = PERMISSIONS[user && user.role] || [];
  return p.includes('*') || p.includes(perm);
}
const requirePerm = perm => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Connexion requise', 'unauthenticated'));
  if (!can(req.user, perm)) return next(forbidden('Permission insuffisante'));
  next();
};
const requireRoles = (...roles) => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Connexion requise', 'unauthenticated'));
  if (!roles.includes(req.user.role)) return next(forbidden());
  next();
};
const isStaff = u => u && ['admin', 'manager'].includes(u.role);

// Journal d'audit (opérations sensibles / administratives)
async function audit(req, action, entity, entityId, details, client) {
  const q = client ? client.query.bind(client) : query;
  await q('INSERT INTO audit_logs(user_id,action,entity,entity_id,details,ip) VALUES ($1,$2,$3,$4,$5,$6)',
    [req && req.user ? req.user.id : null, action, entity || null, entityId == null ? null : String(entityId),
      details ? JSON.stringify(details) : null, req && req.ip ? req.ip : null]);
}

// Notifications : toujours enregistrées en base (in-app). E-mail/SMS: sent_at reste NULL tant
// qu'aucun fournisseur n'est branché (voir services/mailer.js) — on ne prétend jamais avoir envoyé.
async function notify(userId, type, title, body, link, client) {
  const q = client ? client.query.bind(client) : query;
  await q('INSERT INTO notifications(user_id,type,title,body,link) VALUES ($1,$2,$3,$4,$5)', [userId, type, title, body || null, link || null]);
}

const pi = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(Number(n) / 1000).replace(/[\u202f\u00a0]/g, ' ') + ' π';
const fcfa = pi;
const slugify = s => s.toString().replace(/œ/gi, 'oe').replace(/æ/gi, 'ae').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

const UNITS = ['piece', 'sac', 'kg', 'tonne', 'metre', 'm2', 'm3', 'rouleau', 'carton', 'paquet', 'lot'];
const UNIT_LABELS = { piece: 'pièce', sac: 'sac', kg: 'kg', tonne: 'tonne', metre: 'm', m2: 'm²', m3: 'm³', rouleau: 'rouleau', carton: 'carton', paquet: 'paquet', lot: 'lot' };

module.exports = {
  z, HttpError, bad, notFound, forbidden, conflict, wrap, parse,
  signToken, setAuthCookie, clearAuthCookie, loadUser, requireAuth, requirePerm, requireRoles, can, isStaff,
  audit, notify, pi, fcfa, slugify, UNITS, UNIT_LABELS, PERMISSIONS,
};
