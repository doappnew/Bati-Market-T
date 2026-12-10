const express = require('express');
const { query } = require('../db');
const L = require('../lib');
const { z } = L;
const r = express.Router();

const isPro = u => u && u.role === 'pro' && u.pro_status === 'approved';

const PRODUCT_COLS = `
  p.id, p.sku, p.slug, p.name, p.price, p.old_price, p.wholesale_price, p.wholesale_min_qty, p.unit, p.min_qty,
  p.is_featured, p.quote_only, p.sold_count, p.rating_avg, p.rating_count, p.created_at,
  c.name AS category_name, c.slug AS category_slug, b.name AS brand_name, b.slug AS brand_slug,
  (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY sort_order, id LIMIT 1) AS image,
  COALESCE((SELECT sum(quantity-reserved) FROM stock_levels s WHERE s.product_id=p.id),0)::int AS stock`;

function shape(row, user) {
  const { pro_price, ...rest } = row;
  const out = { ...rest, in_stock: row.stock > 0, low_stock: row.stock > 0 && row.stock <= (row.low_stock_threshold || 10) };
  if (isPro(user) && pro_price != null) out.pro_price = pro_price;
  return out;
}

r.get('/categories', L.wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT c.*, (SELECT count(*)::int FROM products p WHERE p.is_active AND (p.category_id=c.id OR p.category_id IN (SELECT id FROM categories x WHERE x.parent_id=c.id))) AS product_count
      FROM categories c WHERE c.is_active ORDER BY c.sort_order, c.name`);
  const roots = rows.filter(c => !c.parent_id).map(c => ({ ...c, children: rows.filter(k => k.parent_id === c.id) }));
  res.json({ categories: roots });
}));

r.get('/brands', L.wrap(async (_req, res) => {
  const { rows } = await query('SELECT b.*, (SELECT count(*)::int FROM products p WHERE p.brand_id=b.id AND p.is_active) AS product_count FROM brands b ORDER BY name');
  res.json({ brands: rows });
}));

const listSchema = z.object({
  q: z.string().trim().max(100).optional(), category: z.string().optional(), brand: z.string().optional(),
  min_price: z.coerce.number().int().min(0).optional(), max_price: z.coerce.number().int().min(0).optional(),
  in_stock: z.enum(['1', 'true']).optional(), featured: z.enum(['1', 'true']).optional(), promo: z.enum(['1', 'true']).optional(),
  sort: z.enum(['relevance', 'popular', 'price_asc', 'price_desc', 'newest']).default('popular'),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(60).default(24),
});

r.get('/products', L.wrap(async (req, res) => {
  const f = L.parse(listSchema, req.query);
  const where = ['p.is_active']; const params = []; const add = v => { params.push(v); return '$' + params.length; };
  let rank = '0';
  if (f.q) {
    const terms = f.q.toLowerCase().split(/\s+/).map(t => t.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
    const like = add('%' + f.q.replace(/[%_]/g, '') + '%');
    if (terms.length) {
      const tsq = add(terms.map(t => t + ':*').join(' & '));
      where.push(`(p.search_vector @@ to_tsquery('simple', ${tsq}) OR p.name ILIKE ${like} OR p.sku ILIKE ${like} OR b.name ILIKE ${like} OR c.name ILIKE ${like})`);
      rank = `ts_rank(p.search_vector, to_tsquery('simple', ${tsq})) + (CASE WHEN p.sku ILIKE ${like} THEN 1 ELSE 0 END)`;
    } else where.push(`(p.name ILIKE ${like} OR p.sku ILIKE ${like})`);
  }
  if (f.category) {
    where.push(`(c.slug = ${add(f.category)} OR c.parent_id IN (SELECT id FROM categories WHERE slug = $${params.length}))`);
  }
  if (f.brand) { const slugs = f.brand.split(',').filter(Boolean); where.push(`b.slug = ANY(${add(slugs)})`); }
  if (f.min_price != null) where.push(`p.price >= ${add(f.min_price)}`);
  if (f.max_price != null) where.push(`p.price <= ${add(f.max_price)}`);
  if (f.featured) where.push('p.is_featured');
  if (f.promo) where.push('p.old_price IS NOT NULL AND p.old_price > p.price');
  if (f.in_stock) where.push('COALESCE((SELECT sum(quantity-reserved) FROM stock_levels s WHERE s.product_id=p.id),0) > 0');
  const order = { relevance: f.q ? `${rank} DESC, p.sold_count DESC` : 'p.sold_count DESC', popular: 'p.sold_count DESC, p.rating_avg DESC, p.id',
    price_asc: 'p.price ASC, p.id', price_desc: 'p.price DESC, p.id', newest: 'p.created_at DESC, p.id DESC' }[f.sort === 'popular' && f.q ? 'relevance' : f.sort];
  const base = `FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id WHERE ${where.join(' AND ')}`;
  const { rows: [{ total }] } = await query(`SELECT count(*)::int AS total ${base}`, params);
  const { rows } = await query(
    `SELECT ${PRODUCT_COLS}, p.pro_price, p.low_stock_threshold ${base} ORDER BY ${order} LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}`, params);
  res.json({ products: rows.map(x => shape(x, req.user)), total, page: f.page, pages: Math.ceil(total / f.limit) });
}));

// Suggestions pour la recherche intelligente (auto-complétion)
r.get('/search/suggest', L.wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (q.length < 2) return res.json({ products: [], categories: [], brands: [] });
  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const [p, c, b] = await Promise.all([
    query(`SELECT p.id,p.name,p.slug,p.price,(SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY sort_order LIMIT 1) AS image
             FROM products p WHERE p.is_active AND (p.name ILIKE $1 OR p.sku ILIKE $1) ORDER BY p.sold_count DESC LIMIT 6`, [like]),
    query('SELECT name,slug FROM categories WHERE is_active AND name ILIKE $1 LIMIT 4', [like]),
    query('SELECT name,slug FROM brands WHERE name ILIKE $1 LIMIT 4', [like]),
  ]);
  res.json({ products: p.rows, categories: c.rows, brands: b.rows });
}));

r.get('/products/:slug', L.wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT ${PRODUCT_COLS}, p.id, p.description, p.specs, p.warranty, p.weight_kg, p.dimensions, p.pro_price, p.low_stock_threshold,
            p.category_id, v.name AS vendor_name
       FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id JOIN vendors v ON v.id=p.vendor_id
      WHERE (p.slug=$1 OR p.id::text=$1) AND p.is_active`, [req.params.slug]);
  if (!rows[0]) throw L.notFound('Produit introuvable');
  const p = rows[0];
  const [images, tiers, similar, reviews, fav] = await Promise.all([
    query('SELECT url, alt FROM product_images WHERE product_id=$1 ORDER BY sort_order, id', [p.id]),
    query('SELECT min_qty, price FROM price_tiers WHERE product_id=$1 ORDER BY min_qty', [p.id]),
    query(`SELECT ${PRODUCT_COLS}, p.pro_price, p.low_stock_threshold FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id
            WHERE p.is_active AND p.category_id=$1 AND p.id<>$2 ORDER BY p.sold_count DESC LIMIT 4`, [p.category_id, p.id]),
    query(`SELECT r.rating, r.comment, r.created_at, split_part(u.full_name,' ',1) AS author FROM reviews r JOIN users u ON u.id=r.user_id
            WHERE r.product_id=$1 ORDER BY r.created_at DESC LIMIT 20`, [p.id]),
    req.user ? query('SELECT 1 FROM favorites WHERE user_id=$1 AND product_id=$2', [req.user.id, p.id]) : { rowCount: 0 },
  ]);
  res.json({ product: { ...shape(p, req.user), description: p.description, specs: p.specs, warranty: p.warranty, weight_kg: p.weight_kg,
    dimensions: p.dimensions, vendor_name: p.vendor_name, images: images.rows, tiers: tiers.rows, is_favorite: fav.rowCount > 0 },
    similar: similar.rows.map(x => shape(x, req.user)), reviews: reviews.rows });
}));

// Avis : réservés aux clients ayant reçu le produit
r.post('/products/:id/reviews', L.requireAuth, L.wrap(async (req, res) => {
  const b = L.parse(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }), req.body);
  const { rowCount } = await query(
    `SELECT 1 FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.user_id=$1 AND oi.product_id=$2 AND o.status='delivered'`, [req.user.id, req.params.id]);
  if (!rowCount) throw L.forbidden('Seuls les clients ayant reçu ce produit peuvent le noter');
  await query(`INSERT INTO reviews(product_id,user_id,rating,comment) VALUES ($1,$2,$3,$4)
               ON CONFLICT (product_id,user_id) DO UPDATE SET rating=$3, comment=$4, created_at=now()`, [req.params.id, req.user.id, b.rating, b.comment || null]);
  await query(`UPDATE products SET rating_avg=(SELECT round(avg(rating)::numeric,2) FROM reviews WHERE product_id=$1),
               rating_count=(SELECT count(*) FROM reviews WHERE product_id=$1) WHERE id=$1`, [req.params.id]);
  res.status(201).json({ ok: true });
}));

// Données de la page d'accueil
r.get('/home', L.wrap(async (req, res) => {
  const section = async (cond, order, n = 8) => (await query(
    `SELECT ${PRODUCT_COLS}, p.pro_price, p.low_stock_threshold FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id
      WHERE p.is_active AND ${cond} ORDER BY ${order} LIMIT ${n}`)).rows.map(x => shape(x, req.user));
  const [popular, best, fresh, promos, brands, promotions, reviews, cats] = await Promise.all([
    section('p.is_featured', 'p.sold_count DESC, p.id'), section('p.sold_count > 0', 'p.sold_count DESC'), section('TRUE', 'p.created_at DESC, p.id DESC'),
    section('p.old_price > p.price', '(p.old_price - p.price) DESC'),
    query('SELECT name, slug, logo_url FROM brands ORDER BY name LIMIT 12'),
    query(`SELECT code,label,kind,value,min_order,ends_at FROM promotions WHERE is_active AND code IS NOT NULL AND pro_only=false AND starts_at<=now() AND (ends_at IS NULL OR ends_at>=now()) ORDER BY id DESC LIMIT 3`),
    query(`SELECT r.rating, r.comment, split_part(u.full_name,' ',1) AS author, p.name AS product FROM reviews r JOIN users u ON u.id=r.user_id JOIN products p ON p.id=r.product_id
            WHERE r.comment IS NOT NULL AND r.rating>=4 ORDER BY r.created_at DESC LIMIT 6`),
    query(`SELECT id,name,slug,image_url,icon FROM categories WHERE parent_id IS NULL AND is_active ORDER BY sort_order LIMIT 12`),
  ]);
  const recommended = req.user ? await section(`p.category_id IN (SELECT p2.category_id FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN products p2 ON p2.id=oi.product_id WHERE o.user_id=${Number(req.user.id)})`, 'p.sold_count DESC', 8) : [];
  res.json({ categories: cats.rows, popular, best_sellers: best, new_arrivals: fresh, promo_products: promos,
    recommended: recommended.length ? recommended : popular.slice(0, 8), brands: brands.rows, promotions: promotions.rows, reviews: reviews.rows });
}));

// Zones de livraison publiques (formulaire d'adresse, estimation)
r.get('/delivery-zones', L.wrap(async (_req, res) => {
  const { rows } = await query('SELECT id,name,city,base_fee,free_above FROM delivery_zones WHERE is_active ORDER BY city,name');
  res.json({ zones: rows });
}));

module.exports = r;
