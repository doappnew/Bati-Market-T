// API d'administration : toutes les routes exigent une permission explicite (rôles admin / manager / driver).
const express = require('express');
const crypto = require('crypto');
const { query, tx } = require('../db');
const L = require('../lib');
const { z } = L;
const orders = require('../services/orders');
const payments = require('../services/payments');
const stockSvc = require('../services/stock');
const pdf = require('../services/pdf');
const config = require('../config');

const r = express.Router();
r.use(L.requireAuth);
const P = L.requirePerm;
const id = z.coerce.number().int().positive();

// ───────── Statistiques ─────────
r.get('/stats', P('stats'), L.wrap(async (req, res) => {
  const period = L.parse(z.enum(['day', 'week', 'month', 'year']).default('month'), req.query.period);
  const trunc = { day: 'day', week: 'week', month: 'month', year: 'year' }[period];
  const span = { day: '30 days', week: '12 weeks', month: '12 months', year: '5 years' }[period];
  const [kpi, series, top, byCat, lowStock, stockValue, customers] = await Promise.all([
    query(`SELECT
        COALESCE(sum(amount),0)::bigint AS revenue FROM payments WHERE kind='payment' AND status='succeeded'`),
    query(`SELECT date_trunc('${trunc}', created_at) AS bucket, count(*)::int AS orders,
                  COALESCE(sum(total) FILTER (WHERE status NOT IN ('cancelled','refunded')),0)::bigint AS sales
             FROM orders WHERE created_at >= now() - interval '${span}' GROUP BY 1 ORDER BY 1`),
    query(`SELECT p.id,p.name,p.sku,sum(oi.quantity)::int AS qty, sum(oi.line_total)::bigint AS revenue FROM order_items oi
             JOIN orders o ON o.id=oi.order_id JOIN products p ON p.id=oi.product_id WHERE o.status NOT IN ('cancelled','refunded','pending_payment','payment_in_progress')
             GROUP BY p.id ORDER BY qty DESC LIMIT 8`),
    query(`SELECT COALESCE(pc.name,c.name) AS category, sum(oi.line_total)::bigint AS revenue FROM order_items oi JOIN orders o ON o.id=oi.order_id
             JOIN products p ON p.id=oi.product_id JOIN categories c ON c.id=p.category_id LEFT JOIN categories pc ON pc.id=c.parent_id
            WHERE o.status NOT IN ('cancelled','refunded','pending_payment','payment_in_progress') GROUP BY 1 ORDER BY 2 DESC`),
    query(`SELECT p.id,p.name,p.sku, COALESCE(sum(s.quantity-s.reserved),0)::int AS available, p.low_stock_threshold
             FROM products p LEFT JOIN stock_levels s ON s.product_id=p.id WHERE p.is_active GROUP BY p.id
            HAVING COALESCE(sum(s.quantity-s.reserved),0) <= p.low_stock_threshold ORDER BY available LIMIT 20`),
    query(`SELECT COALESCE(sum(s.quantity * p.price),0)::bigint AS value FROM stock_levels s JOIN products p ON p.id=s.product_id`),
    query(`SELECT count(DISTINCT user_id)::int AS active FROM orders WHERE created_at >= now() - interval '90 days'`),
  ]);
  const { rows: [c] } = await query(`SELECT
      count(*)::int AS total_orders,
      count(*) FILTER (WHERE status IN ('pending_payment','payment_in_progress'))::int AS pending,
      count(*) FILTER (WHERE payment_status IN ('paid','partial'))::int AS paid,
      count(*) FILTER (WHERE status='delivered')::int AS delivered,
      COALESCE(sum(amount_refunded),0)::bigint AS refunds FROM orders`);
  const { rows: [pc] } = await query("SELECT count(*)::int AS confirmed_payments FROM payments WHERE kind='payment' AND status='succeeded'");
  res.json({ kpi: { revenue: kpi.rows[0].revenue, ...c, confirmed_payments: pc.confirmed_payments, stock_value: stockValue.rows[0].value,
    active_customers: customers.rows[0].active, out_of_stock: lowStock.rows.filter(x => x.available <= 0).length },
    series: series.rows, top_products: top.rows, revenue_by_category: byCat.rows, low_stock: lowStock.rows, period });
}));

// CSV (exports comptables) — le séparateur « ; » ouvre correctement dans Excel en français
const csv = (rows, cols) => '﻿' + [cols.map(c => c.h).join(';'), ...rows.map(r => cols.map(c => {
  let v = c.v(r); if (v == null) v = ''; v = String(v).replace(/"/g, '""');
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; // neutralise l'injection de formules Excel
  return /[;"\n]/.test(v) ? `"${v}"` : v;
}).join(';'))].join('\n');
r.get('/reports/:kind.csv', P('stats'), L.wrap(async (req, res) => {
  const f = L.parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default('2000-01-01'), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default('2999-12-31') }), req.query);
  let out;
  if (req.params.kind === 'sales') {
    const { rows } = await query(`SELECT o.number,o.created_at,o.status,o.payment_status,u.full_name,o.subtotal,o.discount,o.delivery_fee,o.total,o.amount_paid,o.amount_refunded
      FROM orders o JOIN users u ON u.id=o.user_id WHERE o.created_at::date BETWEEN $1 AND $2 ORDER BY o.id`, [f.from, f.to]);
    out = csv(rows, [['Commande', 'number'], ['Date', 'created_at'], ['Statut', 'status'], ['Paiement', 'payment_status'], ['Client', 'full_name'], ['Sous-total', 'subtotal'], ['Remise', 'discount'], ['Livraison', 'delivery_fee'], ['Total', 'total'], ['Payé', 'amount_paid'], ['Remboursé', 'amount_refunded']].map(([h, k]) => ({ h, v: r => r[k] instanceof Date ? r[k].toISOString() : r[k] })));
  } else if (req.params.kind === 'payments') {
    const { rows } = await query(`SELECT p.reference,p.created_at,p.kind,p.purpose,p.provider,p.method,p.status,p.amount,o.number FROM payments p LEFT JOIN orders o ON o.id=p.order_id WHERE p.created_at::date BETWEEN $1 AND $2 ORDER BY p.id`, [f.from, f.to]);
    out = csv(rows, [['Référence', 'reference'], ['Date', 'created_at'], ['Type', 'kind'], ['Nature', 'purpose'], ['Prestataire', 'provider'], ['Moyen', 'method'], ['Statut', 'status'], ['Montant', 'amount'], ['Commande', 'number']].map(([h, k]) => ({ h, v: r => r[k] instanceof Date ? r[k].toISOString() : r[k] })));
  } else if (req.params.kind === 'services') {
    const { rows } = await query(`SELECT sr.number,sr.created_at,sr.status,s.name AS service,u.full_name,sr.city,sr.request_fee,sr.fee_paid_at,sr.quote_amount,sr.amount_paid,sr.scheduled_for
      FROM service_requests sr JOIN services s ON s.id=sr.service_id JOIN users u ON u.id=sr.user_id WHERE sr.created_at::date BETWEEN $1 AND $2 ORDER BY sr.id`, [f.from, f.to]);
    const d = v => v instanceof Date ? v.toISOString() : v;
    out = csv(rows, [['Demande', 'number'], ['Date', 'created_at'], ['Statut', 'status'], ['Service', 'service'], ['Client', 'full_name'], ['Ville', 'city'], ['Frais de demande (milli-π)', 'request_fee'], ['Frais payés le', 'fee_paid_at'], ['Devis (milli-π)', 'quote_amount'], ['Payé (milli-π)', 'amount_paid'], ['Planifié le', 'scheduled_for']].map(([h, k]) => ({ h, v: r => d(r[k]) })));
  } else if (req.params.kind === 'customers') {
    const { rows } = await query(`SELECT u.full_name,u.email,u.phone,u.role,u.pi_username,u.created_at,
        (SELECT count(*) FROM orders o WHERE o.user_id=u.id) AS orders,(SELECT count(*) FROM service_requests sr WHERE sr.user_id=u.id) AS requests
      FROM users u ORDER BY u.id`);
    out = csv(rows, [['Nom', 'full_name'], ['E-mail', 'email'], ['Téléphone', 'phone'], ['Rôle', 'role'], ['Pseudo Pi', 'pi_username'], ['Inscrit le', 'created_at'], ['Commandes', 'orders'], ['Demandes de service', 'requests']].map(([h, k]) => ({ h, v: r => r[k] instanceof Date ? r[k].toISOString() : r[k] })));
  } else if (req.params.kind === 'stock') {
    const { rows } = await query(`SELECT p.sku,p.name,w.name AS warehouse,s.quantity,s.reserved,p.price FROM stock_levels s JOIN products p ON p.id=s.product_id JOIN warehouses w ON w.id=s.warehouse_id ORDER BY p.name`);
    out = csv(rows, [['SKU', 'sku'], ['Produit', 'name'], ['Entrepôt', 'warehouse'], ['Quantité', 'quantity'], ['Réservé', 'reserved'], ['Prix', 'price']].map(([h, k]) => ({ h, v: r => r[k] })));
  } else throw L.notFound();
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${req.params.kind}-${new Date().toISOString().slice(0, 10)}.csv"`).send(out);
}));

// ───────── Comptabilité par période ─────────
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const acctQ = z.object({ from: z.string().regex(dateRe), to: z.string().regex(dateRe), group: z.enum(['day', 'week', 'month', 'year']).default('month') });
async function accounting({ from, to, group }) {
  const tz = "AT TIME ZONE 'Africa/Abidjan'";
  const base = `FROM payments p WHERE p.status='succeeded' AND (p.confirmed_at ${tz})::date BETWEEN $1 AND $2`;
  const [series, byMethod, orders, reqs, topProducts, topServices] = await Promise.all([
    query(`SELECT date_trunc('${group}', p.confirmed_at ${tz})::date AS bucket,
        COALESCE(sum(p.amount) FILTER (WHERE p.kind='payment' AND p.order_id IS NOT NULL),0)::bigint AS products,
        COALESCE(sum(p.amount) FILTER (WHERE p.kind='payment' AND p.service_request_id IS NOT NULL AND p.purpose<>'request_fee'),0)::bigint AS services,
        COALESCE(sum(p.amount) FILTER (WHERE p.kind='payment' AND p.purpose='request_fee'),0)::bigint AS fees,
        COALESCE(sum(p.amount) FILTER (WHERE p.kind='refund'),0)::bigint AS refunds,
        count(*) FILTER (WHERE p.kind='payment')::int AS payments
      ${base} GROUP BY 1 ORDER BY 1`, [from, to]),
    query(`SELECT COALESCE(p.method,p.provider) AS method, COALESCE(sum(p.amount) FILTER (WHERE p.kind='payment'),0)::bigint AS amount, count(*) FILTER (WHERE p.kind='payment')::int AS n ${base} GROUP BY 1 ORDER BY 2 DESC`, [from, to]),
    query(`SELECT count(*)::int AS n, COALESCE(sum(total) FILTER (WHERE status NOT IN ('cancelled','refunded')),0)::bigint AS total FROM orders WHERE (created_at ${tz})::date BETWEEN $1 AND $2`, [from, to]),
    query(`SELECT count(*) FILTER (WHERE status<>'awaiting_fee')::int AS n, count(*) FILTER (WHERE status IN ('quoted'))::int AS quoted,
        count(*) FILTER (WHERE status IN ('paid','scheduled','in_progress','completed'))::int AS accepted, count(*) FILTER (WHERE status='declined')::int AS declined
       FROM service_requests WHERE (created_at ${tz})::date BETWEEN $1 AND $2`, [from, to]),
    query(`SELECT p.name, sum(oi.quantity)::int AS qty, sum(oi.line_total)::bigint AS revenue FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN products p ON p.id=oi.product_id
            WHERE o.status NOT IN ('cancelled','refunded','pending_payment','payment_in_progress') AND (o.created_at ${tz})::date BETWEEN $1 AND $2 GROUP BY p.id ORDER BY revenue DESC LIMIT 8`, [from, to]),
    query(`SELECT s.name, count(*)::int AS n, COALESCE(sum(sr.amount_paid),0)::bigint AS revenue FROM service_requests sr JOIN services s ON s.id=sr.service_id
            WHERE sr.status<>'awaiting_fee' AND (sr.created_at ${tz})::date BETWEEN $1 AND $2 GROUP BY s.id ORDER BY revenue DESC, n DESC LIMIT 8`, [from, to]),
  ]);
  const fmt = b => {
    const d = new Date(b); const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, '0'), dd = String(d.getUTCDate()).padStart(2, '0');
    return group === 'year' ? `${y}` : group === 'month' ? `${y}-${m}` : group === 'week' ? `Sem. du ${dd}/${m}/${y}` : `${dd}/${m}/${y}`;
  };
  const rows = series.rows.map(r => ({ bucket: r.bucket, label: fmt(r.bucket), products: Number(r.products), services: Number(r.services), fees: Number(r.fees), refunds: Number(r.refunds), payments: r.payments,
    gross: Number(r.products) + Number(r.services) + Number(r.fees), net: Number(r.products) + Number(r.services) + Number(r.fees) - Number(r.refunds) }));
  const sum = k => rows.reduce((a, r) => a + r[k], 0);
  const totals = { products: sum('products'), services: sum('services'), fees: sum('fees'), refunds: sum('refunds'), payments: sum('payments'), gross: sum('gross'), net: sum('net'),
    orders: orders.rows[0].n, orders_total: Number(orders.rows[0].total), requests: reqs.rows[0].n, quoted: reqs.rows[0].quoted, accepted: reqs.rows[0].accepted, declined: reqs.rows[0].declined };
  totals.avg_payment = totals.payments ? Math.round((totals.gross) / totals.payments) : 0;
  return { from, to, group, rows, totals, by_method: byMethod.rows.map(r => ({ ...r, amount: Number(r.amount) })), top_products: topProducts.rows.map(r => ({ ...r, revenue: Number(r.revenue) })),
    top_services: topServices.rows.map(r => ({ ...r, revenue: Number(r.revenue) })) };
}
r.get('/accounting', P('stats'), L.wrap(async (req, res) => {
  const q = L.parse(acctQ, req.query);
  if (q.from > q.to) throw L.bad('La date de début doit précéder la date de fin');
  const cur = await accounting(q);
  // période précédente de même durée, pour comparer
  const days = Math.round((new Date(q.to) - new Date(q.from)) / 864e5) + 1;
  const pTo = new Date(new Date(q.from).getTime() - 864e5), pFrom = new Date(pTo.getTime() - (days - 1) * 864e5);
  const prev = await accounting({ from: pFrom.toISOString().slice(0, 10), to: pTo.toISOString().slice(0, 10), group: q.group });
  res.json({ ...cur, previous: { from: pFrom.toISOString().slice(0, 10), to: pTo.toISOString().slice(0, 10), totals: prev.totals } });
}));
r.get('/accounting.csv', P('stats'), L.wrap(async (req, res) => {
  const a = await accounting(L.parse(acctQ, req.query));
  const out = csv([...a.rows, { label: 'TOTAL', ...a.totals }], [['Période', 'label'], ['Produits (milli-π)', 'products'], ['Services (milli-π)', 'services'], ['Frais de devis (milli-π)', 'fees'], ['Remboursements (milli-π)', 'refunds'], ['Net (milli-π)', 'net'], ['Paiements', 'payments']].map(([h, k]) => ({ h, v: r => r[k] })));
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="comptabilite-${a.from}_${a.to}.csv"`).send(out);
}));
r.get('/accounting.pdf', P('stats'), L.wrap(async (req, res) => {
  const a = await accounting(L.parse(acctQ, req.query));
  const buf = await pdf.accountingPdf(a);
  res.type('application/pdf').set('Content-Disposition', `attachment; filename="comptabilite-${a.from}_${a.to}.pdf"`).send(buf);
}));

// Paramètres (frais de demande de devis)
r.get('/settings', P('services'), L.wrap(async (_q, res) => res.json({ service_request_fee: await require('../services/serviceRequests').getFee() })));
r.put('/settings', P('services'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ service_request_fee: z.coerce.number().int().min(0).max(1e9) }), req.body);
  await query(`INSERT INTO settings(key,value) VALUES ('service_request_fee',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=$1::jsonb`, [JSON.stringify(b.service_request_fee)]);
  await L.audit(req, 'settings.fee', 'settings', 'service_request_fee', b);
  res.json({ ok: true });
}));

// ───────── Produits ─────────
const productSchema = z.object({
  sku: z.string().trim().min(2).max(40), name: z.string().trim().min(2).max(200), description: z.string().trim().max(5000).default(''),
  category_id: z.number().int().positive(), brand_id: z.number().int().positive().nullable().optional(), supplier_id: z.number().int().positive().nullable().optional(),
  price: z.number().int().min(0), old_price: z.number().int().min(0).nullable().optional(), pro_price: z.number().int().min(0).nullable().optional(),
  wholesale_price: z.number().int().min(0).nullable().optional(), wholesale_min_qty: z.number().int().min(2).nullable().optional(),
  unit: z.enum(L.UNITS), min_qty: z.number().int().min(1).default(1), low_stock_threshold: z.number().int().min(0).default(10),
  weight_kg: z.number().min(0).nullable().optional(), dimensions: z.string().max(100).nullable().optional(),
  specs: z.record(z.string(), z.string().max(200)).default({}), warranty: z.string().max(100).nullable().optional(),
  is_active: z.boolean().default(true), is_featured: z.boolean().default(false), quote_only: z.boolean().default(false),
  images: z.array(z.string().max(500)).max(10).default([]),
  tiers: z.array(z.object({ min_qty: z.number().int().min(2), price: z.number().int().min(0) })).max(10).default([]),
}).refine(v => !v.wholesale_price || v.wholesale_min_qty, { message: 'seuil de gros requis avec un prix de gros', path: ['wholesale_min_qty'] });

async function saveProduct(c, b, pid) {
  const { rows: [v] } = await c.query('SELECT id FROM vendors WHERE is_platform LIMIT 1');
  const vals = [b.sku, b.name, b.description, b.category_id, b.brand_id ?? null, b.supplier_id ?? null, b.price, b.old_price ?? null, b.pro_price ?? null,
    b.wholesale_price ?? null, b.wholesale_min_qty ?? null, b.unit, b.min_qty, b.low_stock_threshold, b.weight_kg ?? null, b.dimensions ?? null,
    JSON.stringify(b.specs), b.warranty ?? null, b.is_active, b.is_featured, b.quote_only];
  let row;
  if (pid) {
    ({ rows: [row] } = await c.query(`UPDATE products SET sku=$1,name=$2,description=$3,category_id=$4,brand_id=$5,supplier_id=$6,price=$7,old_price=$8,pro_price=$9,
      wholesale_price=$10,wholesale_min_qty=$11,unit=$12,min_qty=$13,low_stock_threshold=$14,weight_kg=$15,dimensions=$16,specs=$17,warranty=$18,
      is_active=$19,is_featured=$20,quote_only=$21 WHERE id=$22 RETURNING *`, [...vals, pid]));
    if (!row) throw L.notFound('Produit introuvable');
  } else {
    let slug = L.slugify(b.name), n = 1;
    while ((await c.query('SELECT 1 FROM products WHERE slug=$1', [slug])).rowCount) slug = `${L.slugify(b.name)}-${++n}`;
    ({ rows: [row] } = await c.query(`INSERT INTO products(sku,name,description,category_id,brand_id,supplier_id,price,old_price,pro_price,wholesale_price,wholesale_min_qty,
      unit,min_qty,low_stock_threshold,weight_kg,dimensions,specs,warranty,is_active,is_featured,quote_only,vendor_id,slug)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`, [...vals, v.id, slug]));
  }
  await c.query('DELETE FROM product_images WHERE product_id=$1', [row.id]);
  for (const [i, url] of b.images.entries()) await c.query('INSERT INTO product_images(product_id,url,sort_order) VALUES ($1,$2,$3)', [row.id, url, i]);
  await c.query('DELETE FROM price_tiers WHERE product_id=$1', [row.id]);
  for (const t of b.tiers) await c.query('INSERT INTO price_tiers(product_id,min_qty,price) VALUES ($1,$2,$3)', [row.id, t.min_qty, t.price]);
  return row;
}
const dupCheck = e => { if (e.code === '23505') throw L.conflict('Cette référence (SKU) existe déjà'); if (e.code === '23503') throw L.bad('Catégorie, marque ou fournisseur invalide'); throw e; };

r.get('/products', P('catalog'), L.wrap(async (req, res) => {
  const q = String(req.query.q || '').trim(); const like = '%' + q.replace(/[%_]/g, '') + '%';
  const { rows } = await query(`SELECT p.id,p.sku,p.name,p.price,p.unit,p.is_active,p.is_featured,c.name AS category,
      COALESCE((SELECT sum(quantity) FROM stock_levels s WHERE s.product_id=p.id),0)::int AS stock,
      (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY sort_order LIMIT 1) AS image
      FROM products p JOIN categories c ON c.id=p.category_id WHERE ($1='' OR p.name ILIKE $2 OR p.sku ILIKE $2) ORDER BY p.id DESC LIMIT 300`, [q, like]);
  res.json({ products: rows });
}));
r.get('/products/:id', P('catalog'), L.wrap(async (req, res) => {
  const { rows: [p] } = await query('SELECT * FROM products WHERE id=$1', [id.parse(req.params.id)]);
  if (!p) throw L.notFound();
  const [im, ti] = await Promise.all([query('SELECT url FROM product_images WHERE product_id=$1 ORDER BY sort_order', [p.id]), query('SELECT min_qty,price FROM price_tiers WHERE product_id=$1 ORDER BY min_qty', [p.id])]);
  res.json({ product: { ...p, images: im.rows.map(x => x.url), tiers: ti.rows } });
}));
r.post('/products', P('catalog'), L.wrap(async (req, res) => {
  const b = L.parse(productSchema, req.body);
  const p = await tx(c => saveProduct(c, b)).catch(dupCheck);
  await L.audit(req, 'product.create', 'product', p.id, { sku: p.sku });
  res.status(201).json({ product: p });
}));
r.put('/products/:id', P('catalog'), L.wrap(async (req, res) => {
  const b = L.parse(productSchema, req.body);
  const p = await tx(c => saveProduct(c, b, id.parse(req.params.id))).catch(dupCheck);
  await L.audit(req, 'product.update', 'product', p.id, { sku: p.sku, price: p.price });
  res.json({ product: p });
}));
r.delete('/products/:id', P('catalog'), L.wrap(async (req, res) => {
  await query('UPDATE products SET is_active=false WHERE id=$1', [id.parse(req.params.id)]); // jamais de suppression : l'historique des commandes reste intact
  await L.audit(req, 'product.deactivate', 'product', req.params.id); res.json({ ok: true });
}));

// Import d'images (stockées en base)
r.post('/media', P('catalog'), express.json({ limit: '8mb' }), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ filename: z.string().max(150), mime: z.enum(['image/jpeg', 'image/png', 'image/webp']), data: z.string().max(7_000_000) }), req.body);
  const buf = Buffer.from(b.data, 'base64');
  const hex = buf.subarray(0, 12).toString('hex');
  const ok = (b.mime === 'image/png' && hex.startsWith('89504e47')) || (b.mime === 'image/jpeg' && hex.startsWith('ffd8ff')) || (b.mime === 'image/webp' && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP');
  if (!buf.length || buf.length > config.maxUploadBytes || !ok) throw L.bad('Image invalide ou supérieure à 5 Mo');
  const { rows: [m] } = await query('INSERT INTO media(filename,mime,data,size,user_id) VALUES ($1,$2,$3,$4,$5) RETURNING id', [b.filename.replace(/[^\w.\- ]/g, '_'), b.mime, buf, buf.length, req.user.id]);
  res.status(201).json({ url: `/media/${m.id}` });
}));

// ───────── Catégories, marques, fournisseurs ─────────
const catSchema = z.object({ name: z.string().trim().min(2).max(100), parent_id: z.number().int().positive().nullable().optional(), description: z.string().max(500).nullable().optional(),
  image_url: z.string().max(500).nullable().optional(), icon: z.string().max(40).nullable().optional(), sort_order: z.number().int().default(0), is_active: z.boolean().default(true) });
r.get('/categories', P('catalog'), L.wrap(async (_q, res) => res.json({ categories: (await query('SELECT * FROM categories ORDER BY parent_id NULLS FIRST, sort_order, name')).rows })));
r.post('/categories', P('catalog'), L.wrap(async (req, res) => {
  const b = L.parse(catSchema, req.body); let slug = L.slugify(b.name), n = 1;
  while ((await query('SELECT 1 FROM categories WHERE slug=$1', [slug])).rowCount) slug = `${L.slugify(b.name)}-${++n}`;
  const { rows: [c] } = await query('INSERT INTO categories(name,slug,parent_id,description,image_url,icon,sort_order,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
    [b.name, slug, b.parent_id ?? null, b.description ?? null, b.image_url ?? null, b.icon ?? null, b.sort_order, b.is_active]);
  await L.audit(req, 'category.create', 'category', c.id); res.status(201).json({ category: c });
}));
r.put('/categories/:id', P('catalog'), L.wrap(async (req, res) => {
  const b = L.parse(catSchema, req.body); const cid = id.parse(req.params.id);
  if (b.parent_id === cid) throw L.bad('Une catégorie ne peut pas être son propre parent');
  const { rows: [c] } = await query('UPDATE categories SET name=$1,parent_id=$2,description=$3,image_url=$4,icon=$5,sort_order=$6,is_active=$7 WHERE id=$8 RETURNING *',
    [b.name, b.parent_id ?? null, b.description ?? null, b.image_url ?? null, b.icon ?? null, b.sort_order, b.is_active, cid]);
  if (!c) throw L.notFound(); await L.audit(req, 'category.update', 'category', cid); res.json({ category: c });
}));
r.delete('/categories/:id', P('catalog'), L.wrap(async (req, res) => {
  try { await query('DELETE FROM categories WHERE id=$1', [id.parse(req.params.id)]); } catch (e) { if (e.code === '23503') throw L.conflict('Catégorie utilisée par des produits : désactivez-la plutôt'); throw e; }
  await L.audit(req, 'category.delete', 'category', req.params.id); res.json({ ok: true });
}));
r.get('/brands', P('catalog'), L.wrap(async (_q, res) => res.json({ brands: (await query('SELECT * FROM brands ORDER BY name')).rows })));
r.post('/brands', P('catalog'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ name: z.string().trim().min(2).max(80), logo_url: z.string().max(500).nullable().optional() }), req.body);
  try { const { rows: [x] } = await query('INSERT INTO brands(name,slug,logo_url) VALUES ($1,$2,$3) RETURNING *', [b.name, L.slugify(b.name), b.logo_url ?? null]); res.status(201).json({ brand: x }); }
  catch (e) { if (e.code === '23505') throw L.conflict('Cette marque existe déjà'); throw e; }
}));
const supSchema = z.object({ name: z.string().trim().min(2).max(120), contact: z.string().max(100).nullable().optional(), phone: z.string().max(30).nullable().optional(), email: z.string().email().nullable().optional(), address: z.string().max(200).nullable().optional(), is_active: z.boolean().default(true) });
r.get('/suppliers', P('suppliers'), L.wrap(async (_q, res) => res.json({ suppliers: (await query('SELECT * FROM suppliers ORDER BY name')).rows })));
r.post('/suppliers', P('suppliers'), L.wrap(async (req, res) => { const b = L.parse(supSchema, req.body);
  const { rows: [s] } = await query('INSERT INTO suppliers(name,contact,phone,email,address,is_active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [b.name, b.contact ?? null, b.phone ?? null, b.email ?? null, b.address ?? null, b.is_active]);
  await L.audit(req, 'supplier.create', 'supplier', s.id); res.status(201).json({ supplier: s }); }));
r.put('/suppliers/:id', P('suppliers'), L.wrap(async (req, res) => { const b = L.parse(supSchema, req.body);
  const { rows: [s] } = await query('UPDATE suppliers SET name=$1,contact=$2,phone=$3,email=$4,address=$5,is_active=$6 WHERE id=$7 RETURNING *', [b.name, b.contact ?? null, b.phone ?? null, b.email ?? null, b.address ?? null, b.is_active, id.parse(req.params.id)]);
  if (!s) throw L.notFound(); res.json({ supplier: s }); }));

// ───────── Stocks ─────────
r.get('/warehouses', P('stock'), L.wrap(async (_q, res) => res.json({ warehouses: (await query('SELECT * FROM warehouses ORDER BY id')).rows })));
r.post('/warehouses', P('stock'), L.wrap(async (req, res) => { const b = L.parse(z.object({ name: z.string().min(2).max(100), city: z.string().min(2).max(80), address: z.string().max(200).optional() }), req.body);
  const { rows: [w] } = await query('INSERT INTO warehouses(name,city,address) VALUES ($1,$2,$3) RETURNING *', [b.name, b.city, b.address || null]); res.status(201).json({ warehouse: w }); }));
r.get('/stock', P('stock'), L.wrap(async (req, res) => {
  const q = String(req.query.q || '').trim(); const like = '%' + q.replace(/[%_]/g, '') + '%';
  const { rows } = await query(`SELECT p.id AS product_id,p.sku,p.name,p.low_stock_threshold,w.id AS warehouse_id,w.name AS warehouse,COALESCE(s.quantity,0) AS quantity,COALESCE(s.reserved,0) AS reserved
      FROM products p CROSS JOIN warehouses w LEFT JOIN stock_levels s ON s.product_id=p.id AND s.warehouse_id=w.id
      WHERE w.is_active AND p.is_active AND ($1='' OR p.name ILIKE $2 OR p.sku ILIKE $2) ORDER BY p.name, w.id LIMIT 500`, [q, like]);
  res.json({ stock: rows });
}));
r.get('/stock/movements', P('stock'), L.wrap(async (req, res) => {
  const pid = req.query.product_id ? id.parse(req.query.product_id) : null;
  const { rows } = await query(`SELECT m.*, p.name, p.sku, w.name AS warehouse, u.full_name AS user_name FROM stock_movements m JOIN products p ON p.id=m.product_id
    JOIN warehouses w ON w.id=m.warehouse_id LEFT JOIN users u ON u.id=m.user_id WHERE ($1::bigint IS NULL OR m.product_id=$1) ORDER BY m.id DESC LIMIT 200`, [pid]);
  res.json({ movements: rows });
}));
// Entrées, sorties, ajustements et inventaires. Un inventaire fixe la quantité exacte comptée.
r.post('/stock/movements', P('stock'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ product_id: z.number().int().positive(), warehouse_id: z.number().int().positive(),
    kind: z.enum(['in', 'out', 'adjust', 'inventory']), quantity: z.number().int(), reason: z.string().trim().max(200).optional() }), req.body);
  await tx(async c => {
    await c.query('INSERT INTO stock_levels(product_id,warehouse_id,quantity) VALUES ($1,$2,0) ON CONFLICT DO NOTHING', [b.product_id, b.warehouse_id]);
    const { rows: [lv] } = await c.query('SELECT * FROM stock_levels WHERE product_id=$1 AND warehouse_id=$2 FOR UPDATE', [b.product_id, b.warehouse_id]);
    let delta;
    if (b.kind === 'in') { if (b.quantity <= 0) throw L.bad('Quantité positive requise'); delta = b.quantity; }
    else if (b.kind === 'out') { if (b.quantity <= 0) throw L.bad('Quantité positive requise'); delta = -b.quantity; }
    else if (b.kind === 'adjust') delta = b.quantity;
    else { if (b.quantity < 0) throw L.bad('Quantité comptée invalide'); delta = b.quantity - lv.quantity; }
    const next = lv.quantity + delta;
    if (next < 0) throw L.conflict('Le stock ne peut pas devenir négatif');
    if (next < lv.reserved) throw L.conflict(`Impossible : ${lv.reserved} unités sont réservées par des commandes en cours`);
    await c.query('UPDATE stock_levels SET quantity=$1 WHERE product_id=$2 AND warehouse_id=$3', [next, b.product_id, b.warehouse_id]);
    await stockSvc.move(c, { productId: b.product_id, warehouseId: b.warehouse_id, kind: b.kind, quantity: delta, reason: b.reason, userId: req.user.id });
    await L.audit(req, 'stock.' + b.kind, 'product', b.product_id, { delta, warehouse: b.warehouse_id, reason: b.reason }, c);
  });
  res.status(201).json({ ok: true });
}));

// ───────── Commandes ─────────
r.get('/orders', P('orders'), L.wrap(async (req, res) => {
  const f = L.parse(z.object({ status: z.string().optional(), q: z.string().max(60).optional(), page: z.coerce.number().int().min(1).default(1) }), req.query);
  const params = []; const w = [];
  if (f.status) { params.push(f.status); w.push(`o.status=$${params.length}`); }
  if (f.q) { params.push('%' + f.q.replace(/[%_]/g, '') + '%'); w.push(`(o.number ILIKE $${params.length} OR u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const { rows } = await query(`SELECT o.id,o.number,o.status,o.payment_status,o.total,o.amount_paid,o.created_at,u.full_name,u.role AS customer_role,o.ship_snapshot->>'city' AS city
    FROM orders o JOIN users u ON u.id=o.user_id ${where} ORDER BY o.id DESC LIMIT 50 OFFSET ${(f.page - 1) * 50}`, params);
  res.json({ orders: rows });
}));
r.get('/orders/:id', P('orders'), L.wrap(async (req, res) => {
  const oid = id.parse(req.params.id);
  const { rows: [o] } = await query('SELECT o.*, u.full_name, u.email, u.phone AS user_phone, u.company_name FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1', [oid]);
  if (!o) throw L.notFound();
  const [items, hist, pays, del] = await Promise.all([query('SELECT * FROM order_items WHERE order_id=$1', [oid]),
    query('SELECT h.status,h.note,h.created_at,u.full_name AS by FROM order_status_history h LEFT JOIN users u ON u.id=h.user_id WHERE order_id=$1 ORDER BY h.id', [oid]),
    query('SELECT * FROM payments WHERE order_id=$1 ORDER BY id', [oid]),
    query('SELECT d.*, c.name AS carrier_name FROM deliveries d LEFT JOIN carriers c ON c.id=d.carrier_id WHERE order_id=$1', [oid])]);
  res.json({ order: o, items: items.rows, history: hist.rows, payments: pays.rows.map(({ raw_payload, ...p }) => p), delivery: del.rows[0] || null, transitions: orders.ADMIN_TRANSITIONS[o.status] || [] });
}));
r.post('/orders/:id/status', P('orders'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ status: z.enum(orders.ORDER_STATUSES), note: z.string().trim().max(300).optional() }), req.body);
  await orders.adminSetStatus(req, id.parse(req.params.id), b.status, b.note); res.json({ ok: true });
}));
r.post('/orders/:id/payments', P('payments'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ amount: z.number().int().positive(), method: z.enum(['cash', 'transfer', 'momo_manual', 'card_terminal']), note: z.string().max(200).optional() }), req.body);
  res.status(201).json({ payment: await payments.recordManual(req, id.parse(req.params.id), b) });
}));
r.post('/orders/:id/refund', P('payments'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ amount: z.number().int().positive().optional(), reason: z.string().trim().min(3).max(200), restock: z.boolean().default(true) }), req.body);
  res.status(201).json(await payments.refund(req, id.parse(req.params.id), b));
}));
r.get('/payments', P('payments'), L.wrap(async (_req, res) => {
  const { rows } = await query(`SELECT p.id,p.reference,p.kind,p.purpose,p.provider,p.method,p.status,p.amount,p.created_at,p.confirmed_at,p.failure_reason,o.number AS order_number
    FROM payments p JOIN orders o ON o.id=p.order_id ORDER BY p.id DESC LIMIT 200`);
  res.json({ payments: rows });
}));
r.get('/payments/reconcile', P('payments'), L.wrap(async (_req, res) => res.json(await payments.reconcile())));
r.get('/payment-events', P('payments'), L.wrap(async (_req, res) => res.json({ events: (await query('SELECT id,provider,reference,signature_ok,outcome,created_at FROM payment_events ORDER BY id DESC LIMIT 100')).rows })));
r.post('/maintenance/expire-orders', P('orders'), L.wrap(async (req, res) => { const n = await orders.expireUnpaid(); await L.audit(req, 'orders.expire', null, null, { n }); res.json({ expired: n }); }));

// ───────── Livraisons ─────────
const zoneSchema = z.object({ name: z.string().trim().min(2).max(80), city: z.string().trim().min(2).max(80), base_fee: z.number().int().min(0), per_kg_fee: z.number().int().min(0).default(0),
  per_m3_fee: z.number().int().min(0).default(0), free_above: z.number().int().min(0).nullable().optional(), is_active: z.boolean().default(true) });
r.get('/zones', P('deliveries'), L.wrap(async (_q, res) => res.json({ zones: (await query('SELECT * FROM delivery_zones ORDER BY city,name')).rows })));
r.post('/zones', P('deliveries'), L.wrap(async (req, res) => { const b = L.parse(zoneSchema, req.body);
  try { const { rows: [z_] } = await query('INSERT INTO delivery_zones(name,city,base_fee,per_kg_fee,per_m3_fee,free_above,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [b.name, b.city, b.base_fee, b.per_kg_fee, b.per_m3_fee, b.free_above ?? null, b.is_active]);
    await L.audit(req, 'zone.create', 'zone', z_.id); res.status(201).json({ zone: z_ }); } catch (e) { if (e.code === '23505') throw L.conflict('Cette zone existe déjà'); throw e; } }));
r.put('/zones/:id', P('deliveries'), L.wrap(async (req, res) => { const b = L.parse(zoneSchema, req.body);
  const { rows: [z_] } = await query('UPDATE delivery_zones SET name=$1,city=$2,base_fee=$3,per_kg_fee=$4,per_m3_fee=$5,free_above=$6,is_active=$7 WHERE id=$8 RETURNING *', [b.name, b.city, b.base_fee, b.per_kg_fee, b.per_m3_fee, b.free_above ?? null, b.is_active, id.parse(req.params.id)]);
  if (!z_) throw L.notFound(); await L.audit(req, 'zone.update', 'zone', z_.id); res.json({ zone: z_ }); }));
const carrierSchema = z.object({ name: z.string().trim().min(2).max(100), phone: z.string().max(30).nullable().optional(), vehicle: z.enum(['moto', 'tricycle', 'camionnette', 'camion']),
  plate: z.string().max(20).nullable().optional(), max_weight_kg: z.number().int().min(1).default(100), user_id: z.number().int().positive().nullable().optional(), is_active: z.boolean().default(true) });
r.get('/carriers', P('deliveries'), L.wrap(async (_q, res) => res.json({ carriers: (await query('SELECT * FROM carriers ORDER BY name')).rows })));
r.post('/carriers', P('deliveries'), L.wrap(async (req, res) => { const b = L.parse(carrierSchema, req.body);
  const { rows: [c] } = await query('INSERT INTO carriers(name,phone,vehicle,plate,max_weight_kg,user_id,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [b.name, b.phone ?? null, b.vehicle, b.plate ?? null, b.max_weight_kg, b.user_id ?? null, b.is_active]);
  await L.audit(req, 'carrier.create', 'carrier', c.id); res.status(201).json({ carrier: c }); }));
r.put('/carriers/:id', P('deliveries'), L.wrap(async (req, res) => { const b = L.parse(carrierSchema, req.body);
  const { rows: [c] } = await query('UPDATE carriers SET name=$1,phone=$2,vehicle=$3,plate=$4,max_weight_kg=$5,user_id=$6,is_active=$7 WHERE id=$8 RETURNING *', [b.name, b.phone ?? null, b.vehicle, b.plate ?? null, b.max_weight_kg, b.user_id ?? null, b.is_active, id.parse(req.params.id)]);
  if (!c) throw L.notFound(); res.json({ carrier: c }); }));

r.get('/deliveries', P('deliveries'), L.wrap(async (_req, res) => {
  const { rows } = await query(`SELECT d.id,d.status,d.scheduled_for,d.tracking_code,o.id AS order_id,o.number,o.status AS order_status,o.ship_snapshot,c.name AS carrier_name
    FROM orders o LEFT JOIN deliveries d ON d.order_id=o.id LEFT JOIN carriers c ON c.id=d.carrier_id
    WHERE o.status IN ('paid','confirmed','preparing','ready_to_ship','out_for_delivery') ORDER BY o.id DESC LIMIT 200`);
  res.json({ deliveries: rows });
}));
// Affectation / programmation d'une livraison
r.post('/orders/:id/delivery', P('deliveries'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ carrier_id: z.number().int().positive(), scheduled_for: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), notes: z.string().max(300).optional() }), req.body);
  const oid = id.parse(req.params.id);
  const d = await tx(async c => {
    const { rows: [o] } = await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [oid]);
    if (!o) throw L.notFound('Commande introuvable');
    if (['cancelled', 'refunded', 'delivered', 'pending_payment', 'payment_in_progress'].includes(o.status)) throw L.conflict('Cette commande ne peut pas être affectée à une livraison');
    const { rows: [car] } = await c.query('SELECT * FROM carriers WHERE id=$1 AND is_active', [b.carrier_id]);
    if (!car) throw L.bad('Transporteur invalide');
    const { rows: [{ w }] } = await c.query('SELECT COALESCE(sum(oi.quantity*p.weight_kg),0)::float AS w FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE oi.order_id=$1', [oid]);
    if (w > car.max_weight_kg) throw L.conflict(`Charge de ${Math.ceil(w)} kg supérieure à la capacité du véhicule (${car.max_weight_kg} kg)`);
    const tracking = 'BM' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const { rows: [del] } = await c.query(`INSERT INTO deliveries(order_id,carrier_id,status,scheduled_for,tracking_code,confirmation_code,notes) VALUES ($1,$2,'assigned',$3,$4,$5,$6)
      ON CONFLICT (order_id) DO UPDATE SET carrier_id=$2, scheduled_for=COALESCE($3,deliveries.scheduled_for), notes=COALESCE($6,deliveries.notes), status=CASE WHEN deliveries.status='pending' THEN 'assigned' ELSE deliveries.status END
      RETURNING *`, [oid, b.carrier_id, b.scheduled_for || o.scheduled_for || null, tracking, code, b.notes || null]);
    await c.query("INSERT INTO delivery_events(delivery_id,status,note) VALUES ($1,'assigned',$2)", [del.id, `Affectée à ${car.name} (${car.vehicle})`]);
    await L.notify(o.user_id, 'delivery', `Livraison programmée — ${o.number}`, `Transporteur : ${car.name}. Suivi : ${del.tracking_code}`, `/compte/commandes/${o.id}`, c);
    await L.audit(req, 'delivery.assign', 'order', oid, { carrier: car.id }, c);
    return del;
  });
  res.status(201).json({ delivery: d });
}));

// Livreur : ses propres livraisons
r.get('/driver/deliveries', P('deliveries_own'), L.wrap(async (req, res) => {
  const { rows } = await query(`SELECT d.id,d.status,d.scheduled_for,d.tracking_code,o.number,o.ship_snapshot,o.total,o.amount_paid FROM deliveries d JOIN carriers c ON c.id=d.carrier_id
    JOIN orders o ON o.id=d.order_id WHERE c.user_id=$1 AND d.status<>'delivered' ORDER BY d.scheduled_for NULLS LAST, d.id`, [req.user.id]);
  res.json({ deliveries: rows });
}));
r.post('/deliveries/:id/status', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ status: z.enum(['picked_up', 'in_transit', 'delivered', 'failed']), note: z.string().max(300).optional(), code: z.string().max(10).optional() }), req.body);
  if (!L.can(req.user, 'deliveries') && !L.can(req.user, 'deliveries_own')) throw L.forbidden();
  await tx(async c => {
    const { rows: [d] } = await c.query(`SELECT d.*, c.user_id AS driver_id FROM deliveries d LEFT JOIN carriers c ON c.id=d.carrier_id WHERE d.id=$1 FOR UPDATE OF d`, [id.parse(req.params.id)]);
    if (!d) throw L.notFound();
    if (!L.can(req.user, 'deliveries') && d.driver_id !== req.user.id) throw L.forbidden();
    const { rows: [o] } = await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [d.order_id]);
    if (d.status === 'delivered') throw L.conflict('Livraison déjà terminée');
    if (b.status === 'delivered') {
      if (o.status !== 'out_for_delivery') throw L.conflict('La commande doit être « en cours de livraison »');
      if (!b.code || b.code.toUpperCase() !== d.confirmation_code) throw L.bad('Code de confirmation client incorrect');
      await c.query("UPDATE orders SET status='delivered', updated_at=now() WHERE id=$1", [o.id]);
      await orders.history(c, o.id, 'delivered', 'Livraison confirmée avec le code client', req.user.id);
      await orders.finalizeDelivered(c, o, req.user.id);
      await L.notify(o.user_id, 'delivery', `Commande ${o.number} livrée`, null, `/compte/commandes/${o.id}`, c);
    } else {
      await c.query('UPDATE deliveries SET status=$1 WHERE id=$2', [b.status, d.id]);
      if (b.status === 'failed') await L.notify(o.user_id, 'delivery', `Livraison non aboutie — ${o.number}`, b.note || 'Nous vous recontactons.', `/compte/commandes/${o.id}`, c);
    }
    await c.query('INSERT INTO delivery_events(delivery_id,status,note) VALUES ($1,$2,$3)', [d.id, b.status, b.note || null]);
    await L.audit(req, 'delivery.status', 'delivery', d.id, { status: b.status }, c);
  });
  res.json({ ok: true });
}));

// ───────── Promotions ─────────
const promoSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, 'lettres/chiffres, 3 à 30 caractères').nullable().optional(), label: z.string().trim().min(3).max(120),
  kind: z.enum(['percent', 'fixed']), value: z.number().int().positive(), min_order: z.number().int().min(0).default(0), max_uses: z.number().int().positive().nullable().optional(),
  pro_only: z.boolean().default(false), ends_at: z.string().nullable().optional(), is_active: z.boolean().default(true) }).refine(v => v.kind !== 'percent' || v.value <= 90, { message: 'pourcentage maximal : 90', path: ['value'] });
r.get('/promotions', P('promotions'), L.wrap(async (_q, res) => res.json({ promotions: (await query('SELECT * FROM promotions ORDER BY id DESC')).rows })));
r.post('/promotions', P('promotions'), L.wrap(async (req, res) => { const b = L.parse(promoSchema, req.body);
  try { const { rows: [p] } = await query('INSERT INTO promotions(code,label,kind,value,min_order,max_uses,pro_only,ends_at,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [b.code ?? null, b.label, b.kind, b.value, b.min_order, b.max_uses ?? null, b.pro_only, b.ends_at ?? null, b.is_active]);
    await L.audit(req, 'promo.create', 'promotion', p.id, { code: p.code }); res.status(201).json({ promotion: p }); } catch (e) { if (e.code === '23505') throw L.conflict('Ce code existe déjà'); throw e; } }));
r.put('/promotions/:id', P('promotions'), L.wrap(async (req, res) => { const b = L.parse(promoSchema, req.body);
  const { rows: [p] } = await query('UPDATE promotions SET code=$1,label=$2,kind=$3,value=$4,min_order=$5,max_uses=$6,pro_only=$7,ends_at=$8,is_active=$9 WHERE id=$10 RETURNING *', [b.code ?? null, b.label, b.kind, b.value, b.min_order, b.max_uses ?? null, b.pro_only, b.ends_at ?? null, b.is_active, id.parse(req.params.id)]);
  if (!p) throw L.notFound(); await L.audit(req, 'promo.update', 'promotion', p.id); res.json({ promotion: p }); }));

// ───────── Devis ─────────
r.get('/quotes', P('quotes'), L.wrap(async (req, res) => {
  const st = req.query.status ? String(req.query.status) : null;
  const { rows } = await query(`SELECT q.id,q.number,q.status,q.project_title,q.total,q.valid_until,q.created_at,u.full_name,u.company_name FROM quotes q JOIN users u ON u.id=q.user_id
    WHERE ($1::text IS NULL OR q.status=$1) ORDER BY q.id DESC LIMIT 200`, [st]);
  res.json({ quotes: rows });
}));
r.get('/quotes/:id', P('quotes'), L.wrap(async (req, res) => {
  const qid = id.parse(req.params.id);
  const { rows: [q] } = await query('SELECT q.*, u.full_name,u.email,u.phone,u.company_name FROM quotes q JOIN users u ON u.id=q.user_id WHERE q.id=$1', [qid]);
  if (!q) throw L.notFound();
  const [items, att] = await Promise.all([query(`SELECT qi.*, p.price AS catalog_price, p.pro_price, p.wholesale_price FROM quote_items qi LEFT JOIN products p ON p.id=qi.product_id WHERE quote_id=$1 ORDER BY qi.id`, [qid]),
    query('SELECT id,filename,mime,size FROM quote_attachments WHERE quote_id=$1', [qid])]);
  res.json({ quote: q, items: items.rows, attachments: att.rows });
}));
// Établissement du devis : quantités, prix, transport, remise
r.put('/quotes/:id', P('quotes'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ items: z.array(z.object({ id: z.number().int().positive(), quantity: z.number().int().min(1), unit_price: z.number().int().min(0) })).min(1),
    transport_fee: z.number().int().min(0).default(0), discount: z.number().int().min(0).default(0), valid_days: z.number().int().min(1).max(180).default(15), admin_notes: z.string().max(1000).optional() }), req.body);
  const qid = id.parse(req.params.id);
  const q = await tx(async c => {
    const { rows: [q] } = await c.query('SELECT * FROM quotes WHERE id=$1 FOR UPDATE', [qid]);
    if (!q) throw L.notFound();
    if (!['requested', 'in_review', 'sent'].includes(q.status)) throw L.conflict('Ce devis ne peut plus être modifié');
    let subtotal = 0;
    for (const it of b.items) {
      const lt = it.quantity * it.unit_price; subtotal += lt;
      const r_ = await c.query('UPDATE quote_items SET quantity=$1, unit_price=$2, line_total=$3 WHERE id=$4 AND quote_id=$5', [it.quantity, it.unit_price, lt, it.id, qid]);
      if (!r_.rowCount) throw L.bad('Ligne de devis inconnue');
    }
    if (b.discount > subtotal) throw L.bad('La remise dépasse le sous-total');
    const total = subtotal - b.discount + b.transport_fee;
    const { rows: [u] } = await c.query(`UPDATE quotes SET subtotal=$1,discount=$2,transport_fee=$3,total=$4,admin_notes=$5,status=CASE WHEN status='requested' THEN 'in_review' ELSE status END,
      valid_until=now() + ($6 || ' days')::interval WHERE id=$7 RETURNING *`, [subtotal, b.discount, b.transport_fee, total, b.admin_notes ?? null, String(b.valid_days), qid]);
    await L.audit(req, 'quote.price', 'quote', qid, { total }, c); return u;
  });
  res.json({ quote: q });
}));
r.post('/quotes/:id/send', P('quotes'), L.wrap(async (req, res) => {
  const qid = id.parse(req.params.id);
  await tx(async c => {
    const { rows: [q] } = await c.query('SELECT * FROM quotes WHERE id=$1 FOR UPDATE', [qid]);
    if (!q) throw L.notFound();
    if (!['in_review', 'sent'].includes(q.status) || !q.total) throw L.conflict('Renseignez d\'abord les prix du devis');
    const { rowCount } = await c.query('SELECT 1 FROM quote_items WHERE quote_id=$1 AND unit_price=0', [qid]);
    if (rowCount) throw L.conflict('Certaines lignes n\'ont pas de prix');
    await c.query("UPDATE quotes SET status='sent', sent_at=now() WHERE id=$1", [qid]);
    await L.notify(q.user_id, 'quote', `Votre devis ${q.number} est prêt`, `Montant : ${L.fcfa(q.total)}. Valable jusqu'au ${new Date(q.valid_until).toLocaleDateString('fr-FR')}.`, `/compte/devis/${q.id}`, c);
    await L.audit(req, 'quote.send', 'quote', qid, null, c);
  });
  res.json({ ok: true });
}));

// ───────── Clients & utilisateurs ─────────
r.get('/users', P('customers'), L.wrap(async (req, res) => {
  const q = String(req.query.q || '').trim(); const like = '%' + q.replace(/[%_]/g, '') + '%';
  const { rows } = await query(`SELECT u.id,u.email,u.phone,u.full_name,u.role,u.company_name,u.pro_status,u.is_active,u.created_at,
      (SELECT count(*)::int FROM orders o WHERE o.user_id=u.id) AS orders, (SELECT COALESCE(sum(total),0)::bigint FROM orders o WHERE o.user_id=u.id AND o.status NOT IN ('cancelled','refunded')) AS spent
    FROM users u WHERE ($1='' OR u.email ILIKE $2 OR u.full_name ILIKE $2 OR u.company_name ILIKE $2) ORDER BY u.id DESC LIMIT 200`, [q, like]);
  res.json({ users: rows });
}));
r.patch('/users/:id', P('customers'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ is_active: z.boolean().optional(), pro_status: z.enum(['approved', 'rejected']).optional(), role: z.enum(['customer', 'pro', 'admin', 'manager', 'driver']).optional() }), req.body);
  const uid = id.parse(req.params.id);
  if (b.role && req.user.role !== 'admin') throw L.forbidden('Seul un administrateur peut changer les rôles');
  if ((b.is_active === false || b.role) && uid === req.user.id) throw L.bad('Vous ne pouvez pas modifier votre propre accès');
  if (b.is_active !== undefined && req.user.role !== 'admin') { const { rows: [t] } = await query('SELECT role FROM users WHERE id=$1', [uid]); if (t && ['admin', 'manager'].includes(t.role)) throw L.forbidden(); }
  const { rows: [u] } = await query(`UPDATE users SET is_active=COALESCE($1,is_active), pro_status=COALESCE($2,pro_status), role=COALESCE($3,role),
      token_version = token_version + CASE WHEN $1 = false OR $3 IS NOT NULL THEN 1 ELSE 0 END WHERE id=$4 RETURNING id,email,role,pro_status,is_active`, [b.is_active ?? null, b.pro_status ?? null, b.role ?? null, uid]);
  if (!u) throw L.notFound();
  if (b.pro_status) await L.notify(uid, 'account', b.pro_status === 'approved' ? 'Compte professionnel validé' : 'Compte professionnel refusé', b.pro_status === 'approved' ? 'Vos tarifs professionnels sont actifs.' : null, '/compte');
  await L.audit(req, 'user.update', 'user', uid, b); res.json({ user: u });
}));
r.get('/complaints', P('orders'), L.wrap(async (_q, res) => res.json({ complaints: (await query('SELECT c.*, u.full_name, o.number AS order_number FROM complaints c JOIN users u ON u.id=c.user_id LEFT JOIN orders o ON o.id=c.order_id ORDER BY c.id DESC LIMIT 100')).rows })));
r.post('/complaints/:id/respond', P('orders'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ response: z.string().trim().min(3).max(2000), status: z.enum(['in_progress', 'resolved']) }), req.body);
  const { rows: [c] } = await query('UPDATE complaints SET response=$1,status=$2 WHERE id=$3 RETURNING *', [b.response, b.status, id.parse(req.params.id)]);
  if (!c) throw L.notFound(); await L.notify(c.user_id, 'complaint', 'Réponse à votre réclamation', b.response, '/compte/reclamations'); res.json({ complaint: c });
}));
r.get('/audit', L.requireRoles('admin'), L.wrap(async (_q, res) => res.json({ logs: (await query('SELECT a.*, u.full_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200')).rows })));


// ───────── Services & demandes de devis ─────────
const srv = require('../services/serviceRequests');
const svcSchema = z.object({ name: z.string().trim().min(2).max(120), description: z.string().trim().max(2000).default(''), image_url: z.string().trim().max(500).optional().nullable(),
  from_price: z.coerce.number().int().min(0).optional().nullable(), sort_order: z.coerce.number().int().default(0), is_active: z.boolean().default(true) });
r.get('/services', P('services'), L.wrap(async (_q, res) => res.json({ services: (await query('SELECT * FROM services ORDER BY sort_order, name')).rows })));
r.post('/services', P('services'), L.wrap(async (req, res) => {
  const b = L.parse(svcSchema, req.body);
  const { rows } = await query('INSERT INTO services(slug,name,description,image_url,from_price,sort_order,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [L.slugify(b.name) + '-' + crypto.randomBytes(2).toString('hex'), b.name, b.description, b.image_url || null, b.from_price ?? null, b.sort_order, b.is_active]);
  await L.audit(req, 'service.create', 'service', rows[0].id); res.status(201).json({ service: rows[0] });
}));
r.put('/services/:id', P('services'), L.wrap(async (req, res) => {
  const b = L.parse(svcSchema, req.body);
  const { rows } = await query('UPDATE services SET name=$1,description=$2,image_url=$3,from_price=$4,sort_order=$5,is_active=$6 WHERE id=$7 RETURNING *',
    [b.name, b.description, b.image_url || null, b.from_price ?? null, b.sort_order, b.is_active, L.parse(id, req.params.id)]);
  if (!rows[0]) throw L.notFound(); await L.audit(req, 'service.update', 'service', rows[0].id); res.json({ service: rows[0] });
}));
r.get('/service-requests', P('services'), L.wrap(async (req, res) => res.json({ requests: await srv.listAll({ status: req.query.status, q: req.query.q }) })));
r.get('/service-requests/:id', P('services'), L.wrap(async (req, res) => res.json({ request: await srv.get(L.parse(id, req.params.id)) })));
r.get('/service-requests/:id/quote.pdf', P('services'), L.wrap(async (req, res) => {
  const request = await srv.get(L.parse(id, req.params.id));
  if (!request.quote_amount) throw L.conflict('Le devis n\'est pas encore établi');
  const { rows: [c] } = await query('SELECT full_name,email,phone FROM users WHERE id=$1', [request.user_id]);
  res.type('application/pdf').set('Content-Disposition', `attachment; filename="DEVIS-${request.number}.pdf"`).send(await pdf.serviceQuotePdf({ request, customer: c }));
}));
r.post('/service-requests/:id/quote', P('services'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ amount: z.coerce.number().int().positive().max(1e12), details: z.string().trim().min(3).max(3000),
    valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable() }), req.body);
  await srv.quote(req, L.parse(id, req.params.id), b); res.json({ ok: true });
}));
r.post('/service-requests/:id/schedule', P('services'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ scheduled_for: z.string().datetime({ offset: true }), note: z.string().trim().max(500).optional() }), req.body);
  await srv.schedule(req, L.parse(id, req.params.id), b); res.json({ ok: true });
}));
r.post('/service-requests/:id/status', P('services'), L.wrap(async (req, res) => {
  const b = L.parse(z.object({ status: z.enum(['in_progress', 'completed', 'declined', 'cancelled']), note: z.string().trim().max(500).optional() }), req.body);
  await srv.setStatus(req, L.parse(id, req.params.id), b.status, b.note); res.json({ ok: true });
}));

module.exports = r;
