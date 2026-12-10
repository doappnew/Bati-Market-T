const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { rateLimit } = require('express-rate-limit');
const { query, tx } = require('../db');
const L = require('../lib');
const { z } = L;

const r = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: process.env.NODE_ENV === 'test' ? 1000 : 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Trop de tentatives, réessayez dans quelques minutes.' } });

const password = z.string().min(8, 'au moins 8 caractères').max(100).regex(/[A-Za-z]/, 'doit contenir une lettre').regex(/[0-9]/, 'doit contenir un chiffre');
const phone = z.string().trim().regex(/^\+?[0-9 ]{8,16}$/, 'numéro invalide');
const publicUser = u => ({ pi_linked: !!u.pi_uid, pi_username: u.pi_username || null, id: u.id, email: u.email, phone: u.phone, full_name: u.full_name, role: u.role, company_name: u.company_name,
  pro_status: u.pro_status, loyalty_points: u.loyalty_points, referral_code: u.referral_code });

r.post('/register', authLimiter, L.wrap(async (req, res) => {
  const b = L.parse(z.object({
    email: z.string().trim().toLowerCase().email(), password, full_name: z.string().trim().min(2).max(100), phone: phone.optional(),
    account_type: z.enum(['customer', 'pro']).default('customer'),
    company_name: z.string().trim().max(150).optional(), tax_id: z.string().trim().max(50).optional(), referral_code: z.string().trim().max(20).optional(),
  }).refine(v => v.account_type !== 'pro' || v.company_name, { message: 'nom de l\'entreprise requis', path: ['company_name'] }), req.body);
  const hash = await bcrypt.hash(b.password, 11);
  const code = 'BM' + crypto.randomBytes(3).toString('hex').toUpperCase();
  let referrer = null;
  if (b.referral_code) { const { rows } = await query('SELECT id FROM users WHERE referral_code=$1', [b.referral_code.toUpperCase()]); referrer = rows[0] ? rows[0].id : null; }
  let user;
  try {
    const { rows } = await query(
      `INSERT INTO users(email,phone,password_hash,full_name,role,company_name,tax_id,pro_status,referral_code,referred_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [b.email, b.phone || null, hash, b.full_name, b.account_type, b.company_name || null, b.tax_id || null,
        b.account_type === 'pro' ? 'pending' : 'none', code, referrer]);
    user = rows[0];
  } catch (e) {
    if (e.code === '23505') throw L.conflict('Un compte existe déjà avec cet e-mail');
    throw e;
  }
  await L.notify(user.id, 'welcome', 'Bienvenue sur BATI MARKET', user.role === 'pro' ? 'Votre compte professionnel est en cours de validation.' : 'Votre compte est prêt.', '/compte');
  L.setAuthCookie(res, L.signToken(user));
  res.status(201).json({ user: publicUser(user) });
}));

r.post('/login', authLimiter, L.wrap(async (req, res) => {
  const b = L.parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(100) }), req.body);
  const { rows } = await query('SELECT * FROM users WHERE email=$1', [b.email]);
  const u = rows[0];
  const generic = new L.HttpError(401, 'E-mail ou mot de passe incorrect', 'bad_credentials');
  if (!u) { await bcrypt.compare(b.password, '$2a$11$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinva'); throw generic; }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new L.HttpError(423, 'Compte temporairement verrouillé après plusieurs échecs. Réessayez plus tard.', 'locked');
  if (!(await bcrypt.compare(b.password, u.password_hash))) {
    await query(`UPDATE users SET
      locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END,
      failed_logins = CASE WHEN failed_logins + 1 >= 5 THEN 0 ELSE failed_logins + 1 END WHERE id=$1`, [u.id]);
    throw generic;
  }
  if (!u.is_active) throw L.forbidden('Compte désactivé');
  await query('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
  req.user = u;
  if (['admin', 'manager', 'driver'].includes(u.role)) await L.audit(req, 'auth.login', 'user', u.id);
  L.setAuthCookie(res, L.signToken(u));
  res.json({ user: publicUser(u) });
}));

// Connexion / liaison Pi : seul le jeton d'accès est envoyé ; l'identité est vérifiée auprès de Pi (/v2/me).
r.post('/pi', authLimiter, L.wrap(async (req, res) => {
  const b = L.parse(z.object({ accessToken: z.string().min(10).max(4000) }), req.body);
  const piApi = require('../services/piApi');
  let me;
  try { me = await piApi.me(b.accessToken); } catch (e) { throw new L.HttpError(401, 'Connexion Pi impossible : jeton non reconnu', 'pi_auth'); }
  if (!me || !me.uid) throw new L.HttpError(401, 'Connexion Pi impossible', 'pi_auth');
  const { rows: [byUid] } = await query('SELECT * FROM users WHERE pi_uid=$1', [me.uid]);
  let user;
  if (req.user) {                                   // compte déjà connecté : on lie Pi
    if (byUid && byUid.id !== req.user.id) throw L.conflict('Ce compte Pi est déjà lié à un autre compte BATI MARKET');
    const { rows } = await query('UPDATE users SET pi_uid=$1, pi_username=$2 WHERE id=$3 RETURNING *', [me.uid, me.username || null, req.user.id]);
    user = rows[0];
  } else if (byUid) {                               // retour d'un utilisateur Pi connu
    if (!byUid.is_active) throw L.forbidden('Compte désactivé');
    user = byUid;
  } else {                                          // première visite : compte créé à partir du nom Pi
    const hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
    const { rows } = await query(
      `INSERT INTO users(email,password_hash,full_name,role,referral_code,pi_uid,pi_username) VALUES ($1,$2,$3,'customer',$4,$5,$6) RETURNING *`,
      [`pi_${me.uid}@pi.batimarket.local`, hash, me.username || 'Utilisateur Pi', 'BM' + crypto.randomBytes(3).toString('hex').toUpperCase(), me.uid, me.username || null]);
    user = rows[0];
    await L.notify(user.id, 'welcome', 'Bienvenue sur BATI MARKET', 'Votre compte Pi est prêt.', '/profil');
  }
  L.setAuthCookie(res, L.signToken(user));
  res.json({ user: publicUser(user) });
}));

r.post('/logout', (req, res) => { L.clearAuthCookie(res); res.json({ ok: true }); });

r.get('/me', L.wrap(async (req, res) => {
  if (!req.user) return res.json({ user: null });
  const { rows: [{ count }] } = await query('SELECT count(*)::int AS count FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  const { rows: [{ cart }] } = await query('SELECT COALESCE(sum(quantity),0)::int AS cart FROM cart_items WHERE user_id=$1', [req.user.id]);
  res.json({ user: publicUser(req.user), unread: count, cart_count: cart });
}));

r.use(L.requireAuth);

r.patch('/me', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ full_name: z.string().trim().min(2).max(100).optional(), phone: phone.optional(),
    company_name: z.string().trim().max(150).optional(), tax_id: z.string().trim().max(50).optional() }), req.body);
  const { rows } = await query(
    `UPDATE users SET full_name=COALESCE($1,full_name), phone=COALESCE($2,phone), company_name=COALESCE($3,company_name),
       tax_id=COALESCE($4,tax_id), updated_at=now() WHERE id=$5 RETURNING *`, [b.full_name, b.phone, b.company_name, b.tax_id, req.user.id]);
  res.json({ user: publicUser(rows[0]) });
}));

r.post('/change-password', authLimiter, L.wrap(async (req, res) => {
  const b = L.parse(z.object({ current_password: z.string().min(1), new_password: password }), req.body);
  const { rows: [u] } = await query('SELECT * FROM users WHERE id=$1', [req.user.id]);
  if (!(await bcrypt.compare(b.current_password, u.password_hash))) throw L.bad('Mot de passe actuel incorrect');
  const { rows: [n] } = await query('UPDATE users SET password_hash=$1, token_version=token_version+1 WHERE id=$2 RETURNING *', [await bcrypt.hash(b.new_password, 11), u.id]);
  L.setAuthCookie(res, L.signToken(n)); // les autres sessions sont invalidées
  res.json({ ok: true });
}));

// Demande de compte professionnel pour un compte existant
r.post('/pro-request', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ company_name: z.string().trim().min(2).max(150), tax_id: z.string().trim().max(50).optional() }), req.body);
  if (req.user.role !== 'customer') throw L.conflict('Votre compte n\'est pas éligible');
  await query(`UPDATE users SET role='pro', pro_status='pending', company_name=$1, tax_id=$2 WHERE id=$3`, [b.company_name, b.tax_id || null, req.user.id]);
  res.json({ ok: true });
}));

// ── Adresses ──
const addrSchema = z.object({
  label: z.string().trim().max(40).default('Domicile'), kind: z.enum(['home', 'site']).default('home'),
  recipient: z.string().trim().min(2).max(100), phone, city: z.string().trim().min(2).max(80),
  zone_id: z.coerce.number().int().positive(), street: z.string().trim().min(3).max(200),
  landmark: z.string().trim().max(200).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
  is_default: z.boolean().default(false),
});
r.get('/addresses', L.wrap(async (req, res) => {
  const { rows } = await query(`SELECT a.*, z.name AS zone_name FROM addresses a LEFT JOIN delivery_zones z ON z.id=a.zone_id WHERE user_id=$1 ORDER BY is_default DESC, id DESC`, [req.user.id]);
  res.json({ addresses: rows });
}));
r.post('/addresses', L.wrap(async (req, res) => {
  const b = L.parse(addrSchema, req.body);
  const { rowCount } = await query('SELECT 1 FROM delivery_zones WHERE id=$1 AND is_active', [b.zone_id]);
  if (!rowCount) throw L.bad('Zone de livraison invalide');
  const a = await tx(async c => {
    const { rows: [{ n }] } = await c.query('SELECT count(*)::int AS n FROM addresses WHERE user_id=$1', [req.user.id]);
    const def = b.is_default || n === 0;
    if (def) await c.query('UPDATE addresses SET is_default=false WHERE user_id=$1', [req.user.id]);
    const { rows } = await c.query(
      `INSERT INTO addresses(user_id,label,kind,recipient,phone,city,zone_id,street,landmark,lat,lng,is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [req.user.id, b.label, b.kind, b.recipient, b.phone, b.city, b.zone_id, b.street, b.landmark || null, b.lat ?? null, b.lng ?? null, def]);
    return rows[0];
  });
  res.status(201).json({ address: a });
}));
r.put('/addresses/:id', L.wrap(async (req, res) => {
  const b = L.parse(addrSchema, req.body);
  const a = await tx(async c => {
    if (b.is_default) await c.query('UPDATE addresses SET is_default=false WHERE user_id=$1', [req.user.id]);
    const { rows } = await c.query(
      `UPDATE addresses SET label=$1,kind=$2,recipient=$3,phone=$4,city=$5,zone_id=$6,street=$7,landmark=$8,lat=$9,lng=$10,is_default=$11
        WHERE id=$12 AND user_id=$13 RETURNING *`,
      [b.label, b.kind, b.recipient, b.phone, b.city, b.zone_id, b.street, b.landmark || null, b.lat ?? null, b.lng ?? null, b.is_default, req.params.id, req.user.id]);
    return rows[0];
  });
  if (!a) throw L.notFound();
  res.json({ address: a });
}));
r.delete('/addresses/:id', L.wrap(async (req, res) => {
  try { await query('DELETE FROM addresses WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]); }
  catch (e) { if (e.code === '23503') throw L.conflict('Adresse utilisée par une commande : elle ne peut pas être supprimée'); throw e; }
  res.json({ ok: true });
}));

module.exports = r;
