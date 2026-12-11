// Panier, commandes, paiements, devis, favoris, notifications, réclamations (espace client)
const express = require('express');
const { query, tx } = require('../db');
const L = require('../lib');
const { z } = L;
const orders = require('../services/orders');
const payments = require('../services/payments');
const providers = require('../providers');
const pdf = require('../services/pdf');
const config = require('../config');
const { priceFor, validatePromo } = require('../services/pricing');
const { buildLine } = orders;

const r = express.Router();
r.use(['/cart', '/orders', '/payments', '/quotes', '/favorites', '/notifications', '/complaints', '/dashboard'], L.requireAuth);

// ───────── Panier ─────────
async function cartView(user, { addressId, promoCode } = {}) {
  return tx(async c => {
    const t = await orders.quoteTotals(c, user, { addressId, promoCode });
    const { rows } = await c.query(
      `SELECT ci.product_id, p.slug, p.min_qty,
              (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY sort_order LIMIT 1) AS image,
              COALESCE((SELECT sum(quantity-reserved) FROM stock_levels s WHERE s.product_id=p.id),0)::int AS stock
         FROM cart_items ci JOIN products p ON p.id=ci.product_id WHERE ci.user_id=$1`, [user.id]);
    const extra = Object.fromEntries(rows.map(x => [x.product_id, x]));
    return {
      items: t.lines.map(l => ({ ...l, ...extra[l.product_id], weight: undefined, name_ref: undefined,
        stock_issue: extra[l.product_id].stock < l.quantity })),
      subtotal: t.subtotal, discount: t.discount, promo_code: t.promo ? t.promo.code : null,
      delivery_fee: t.delivery_fee, total: t.total, zone: t.zone ? t.zone.zone_name : null,
    };
  });
}

r.get('/cart', L.wrap(async (req, res) => {
  const q = L.parse(z.object({ address_id: z.coerce.number().int().optional(), promo: z.string().trim().max(40).optional() }), req.query);
  res.json(await cartView(req.user, { addressId: q.address_id, promoCode: q.promo }).catch(e => {
    if (e.code === 'promo') return cartView(req.user, { addressId: q.address_id }).then(v => ({ ...v, promo_error: e.message }));
    throw e;
  }));
}));

r.put('/cart/items', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ product_id: z.number().int().positive(), quantity: z.number().int().min(0).max(100000) }), req.body);
  if (b.quantity === 0) { await query('DELETE FROM cart_items WHERE user_id=$1 AND product_id=$2', [req.user.id, b.product_id]); return res.json(await cartView(req.user)); }
  const { rows: [p] } = await query('SELECT id,name,is_active,quote_only,min_qty FROM products WHERE id=$1', [b.product_id]);
  if (!p || !p.is_active) throw L.notFound('Produit introuvable');
  if (p.quote_only) throw L.bad('Ce produit est vendu sur devis : utilisez « Demander un devis »');
  if (b.quantity < p.min_qty) throw L.bad(`Quantité minimale : ${p.min_qty}`);
  await query(`INSERT INTO cart_items(user_id,product_id,quantity) VALUES ($1,$2,$3)
               ON CONFLICT (user_id,product_id) DO UPDATE SET quantity=$3, updated_at=now()`, [req.user.id, b.product_id, b.quantity]);
  res.json(await cartView(req.user));
}));
r.delete('/cart', L.wrap(async (req, res) => { await query('DELETE FROM cart_items WHERE user_id=$1', [req.user.id]); res.json({ ok: true }); }));

// ───────── Commande ─────────
const checkoutSchema = z.object({
  address_id: z.number().int().positive(), promo_code: z.string().trim().max(40).optional(),
  plan: z.enum(['full', 'deposit']).default('full'), deposit_pct: z.number().int().min(10).max(90).optional(),
  notes: z.string().trim().max(500).optional(), scheduled_for: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
r.post('/orders', L.wrap(async (req, res) => {
  const b = L.parse(checkoutSchema, req.body);
  if (b.scheduled_for && new Date(b.scheduled_for) < new Date(new Date().toDateString())) throw L.bad('La date de livraison souhaitée est passée');
  if (b.plan === 'deposit' && req.user.role !== 'pro') throw L.forbidden('Le paiement par acompte est réservé aux comptes professionnels');
  const order = await orders.checkoutFromCart(req.user, { addressId: b.address_id, promoCode: b.promo_code, plan: b.plan, depositPct: b.deposit_pct, notes: b.notes, scheduledFor: b.scheduled_for });
  res.status(201).json({ order });
}));

r.get('/orders', L.wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT o.id,o.number,o.status,o.payment_status,o.total,o.amount_paid,o.created_at,
            (SELECT count(*)::int FROM order_items WHERE order_id=o.id) AS item_count
       FROM orders o WHERE o.user_id=$1 ORDER BY o.created_at DESC LIMIT 100`, [req.user.id]);
  res.json({ orders: rows });
}));

async function loadOrder(req, id) {
  const { rows: [o] } = await query('SELECT * FROM orders WHERE id=$1', [id]);
  if (!o || (o.user_id !== req.user.id && !L.isStaff(req.user))) throw L.notFound('Commande introuvable');
  return o;
}
r.get('/orders/:id', L.wrap(async (req, res) => {
  const o = await loadOrder(req, req.params.id);
  const [items, hist, pays, del, inv] = await Promise.all([
    query(`SELECT oi.*, p.slug, (SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY sort_order LIMIT 1) AS image FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE order_id=$1`, [o.id]),
    query('SELECT status,note,created_at FROM order_status_history WHERE order_id=$1 ORDER BY id', [o.id]),
    query("SELECT id,reference,kind,purpose,amount,status,method,provider,receipt_number,confirmed_at,created_at,failure_reason FROM payments WHERE order_id=$1 ORDER BY id", [o.id]),
    query(`SELECT d.status,d.tracking_code,d.scheduled_for,d.delivered_at, c.name AS carrier_name, c.phone AS carrier_phone, c.vehicle,
                  (SELECT json_agg(json_build_object('status',e.status,'note',e.note,'at',e.created_at) ORDER BY e.id) FROM delivery_events e WHERE e.delivery_id=d.id) AS events
             FROM deliveries d LEFT JOIN carriers c ON c.id=d.carrier_id WHERE d.order_id=$1`, [o.id]),
    query('SELECT number FROM invoices WHERE order_id=$1', [o.id]),
  ]);
  const { warehouse_id, ...order } = o;
  // Le code de confirmation n'est montré qu'au propriétaire, une fois la commande expédiée.
  let confirmation_code = null;
  if (o.user_id === req.user.id && ['out_for_delivery'].includes(o.status)) {
    const { rows } = await query('SELECT confirmation_code FROM deliveries WHERE order_id=$1', [o.id]); confirmation_code = rows[0] && rows[0].confirmation_code;
  }
  res.json({ order, items: items.rows, history: hist.rows, payments: pays.rows, delivery: del.rows[0] || null, invoice: inv.rows[0] || null, confirmation_code });
}));

r.post('/orders/:id/cancel', L.wrap(async (req, res) => {
  await tx(async c => {
    const { rows: [o] } = await c.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [req.params.id, req.user.id]);
    if (!o) throw L.notFound('Commande introuvable');
    if (!['pending_payment', 'payment_in_progress'].includes(o.status) || o.amount_paid > 0) throw L.conflict('Seules les commandes non payées peuvent être annulées en ligne. Contactez le support.');
    await orders.cancelOrder(c, o, { userId: req.user.id, reason: 'Annulée par le client' });
  });
  res.json({ ok: true });
}));

// Confirmation de réception par le client (saisie du code reçu à la livraison)
r.post('/orders/:id/confirm-receipt', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ code: z.string().trim().min(4).max(10) }), req.body);
  await tx(async c => {
    const { rows: [o] } = await c.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [req.params.id, req.user.id]);
    if (!o) throw L.notFound('Commande introuvable');
    if (o.status !== 'out_for_delivery') throw L.conflict('Cette commande n\'est pas en cours de livraison');
    const { rows: [d] } = await c.query('SELECT * FROM deliveries WHERE order_id=$1', [o.id]);
    if (!d || d.confirmation_code !== b.code.toUpperCase()) throw L.bad('Code de confirmation incorrect');
    await c.query("UPDATE orders SET status='delivered', updated_at=now() WHERE id=$1", [o.id]);
    await orders.history(c, o.id, 'delivered', 'Réception confirmée par le client', req.user.id);
    await c.query("INSERT INTO delivery_events(delivery_id,status,note) VALUES ($1,'delivered','Réception confirmée par le client')", [d.id]);
    await orders.finalizeDelivered(c, o, req.user.id);
  });
  res.json({ ok: true });
}));

// Documents PDF
r.get('/orders/:id/invoice.pdf', L.wrap(async (req, res) => {
  const o = await loadOrder(req, req.params.id);
  const { rows: [invoice] } = await query('SELECT * FROM invoices WHERE order_id=$1', [o.id]);
  if (!invoice) throw L.notFound('La facture est émise dès le premier paiement reçu');
  const [items, pays, cust] = await Promise.all([
    query('SELECT * FROM order_items WHERE order_id=$1', [o.id]),
    query("SELECT * FROM payments WHERE order_id=$1 AND status='succeeded' ORDER BY id", [o.id]),
    query('SELECT full_name,email,phone,company_name FROM users WHERE id=$1', [o.user_id]),
  ]);
  const buf = await pdf.invoicePdf({ invoice, order: o, items: items.rows, customer: cust.rows[0], payments: pays.rows });
  res.type('application/pdf').set('Content-Disposition', `inline; filename="${invoice.number}.pdf"`).send(buf);
}));
r.get('/payments/:reference/receipt.pdf', L.wrap(async (req, res) => {
  const { rows: [p] } = await query("SELECT * FROM payments WHERE reference=$1 AND status='succeeded'", [req.params.reference]);
  if (!p) throw L.notFound('Reçu introuvable');
  if (p.service_request_id) {
    const sr = require('../services/serviceRequests');
    const request = await sr.get(p.service_request_id, L.isStaff(req.user) ? null : req.user.id);
    const { rows: [c] } = await query('SELECT full_name,email FROM users WHERE id=$1', [p.user_id]);
    const b = await pdf.serviceReceiptPdf({ payment: p, request, customer: c });
    return res.type('application/pdf').set('Content-Disposition', `inline; filename="${p.receipt_number}.pdf"`).send(b);
  }
  const o = await loadOrder(req, p.order_id);
  const { rows: [cust] } = await query('SELECT full_name,email FROM users WHERE id=$1', [o.user_id]);
  const buf = await pdf.receiptPdf({ payment: p, order: o, customer: cust });
  res.type('application/pdf').set('Content-Disposition', `inline; filename="${p.receipt_number}.pdf"`).send(buf);
}));

// ───────── Paiements ─────────
r.get('/payments/methods', (_req, res) => res.json({ providers: providers.available(), manual_available: true }));

r.post('/payments/initiate', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ order_id: z.number().int().positive(), provider: z.string().max(20), method: z.string().max(30).optional() }), req.body);
  try { res.status(201).json(await payments.initiate(req.user, b.order_id, b.provider, b.method)); }
  catch (e) { if (!e.status) { console.error('[paiement]', e.message); throw new L.HttpError(502, 'Le prestataire de paiement est momentanément indisponible. Réessayez.', 'provider_error'); } throw e; }
}));

// Au retour du client sur le site : confirmation serveur (n'attend pas le webhook).
r.post('/payments/:reference/sync', L.wrap(async (req, res) => {
  const { rows: [p] } = await query('SELECT user_id FROM payments WHERE reference=$1', [req.params.reference]);
  if (!p || p.user_id !== req.user.id) throw L.notFound('Transaction introuvable');
  const pay = await payments.confirmWithProvider(req.params.reference);
  res.json({ status: pay.status, reference: pay.reference });
}));

// ───────── Devis ─────────
const quoteSchema = z.object({
  project_title: z.string().trim().min(3).max(150), project_description: z.string().trim().max(3000).optional(), site_address: z.string().trim().max(300).optional(),
  items: z.array(z.object({ product_id: z.number().int().positive().optional(), description: z.string().trim().min(2).max(200).optional(), quantity: z.number().int().min(1).max(1000000) })
    .refine(i => i.product_id || i.description, { message: 'produit ou description requis' })).min(1).max(100),
  attachments: z.array(z.object({ filename: z.string().max(150), mime: z.enum(['image/jpeg', 'image/png', 'application/pdf']), data: z.string().max(7_500_000) })).max(6).default([]),
});
r.post('/quotes', L.wrap(async (req, res) => {
  const b = L.parse(quoteSchema, req.body);
  const q = await tx(async c => {
    const { rows: [{ n }] } = await c.query("SELECT nextval('quote_number_seq') AS n");
    const number = `DEV-${new Date().getFullYear()}-${String(n).padStart(5, '0')}`;
    const { rows: [quote] } = await c.query(
      `INSERT INTO quotes(number,user_id,project_title,project_description,site_address) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [number, req.user.id, b.project_title, b.project_description || null, b.site_address || null]);
    for (const it of b.items) {
      let desc = it.description, unit = 'piece', price = 0, pid = it.product_id || null;
      if (pid) {
        const { rows: [p] } = await c.query('SELECT name,unit FROM products WHERE id=$1 AND is_active', [pid]);
        if (!p) throw L.bad('Produit inconnu dans la demande');
        desc = p.name; unit = p.unit;
      }
      await c.query('INSERT INTO quote_items(quote_id,product_id,description,unit,quantity,unit_price,line_total) VALUES ($1,$2,$3,$4,$5,$6,0)', [quote.id, pid, desc, unit, it.quantity, price]);
    }
    for (const a of b.attachments) {
      const buf = Buffer.from(a.data, 'base64');
      if (!buf.length || buf.length > config.maxUploadBytes) throw L.bad(`Pièce jointe « ${a.filename} » invalide ou trop volumineuse (5 Mo max)`);
      const magic = buf.subarray(0, 4).toString('hex');
      const okMagic = (a.mime === 'application/pdf' && buf.subarray(0, 4).toString() === '%PDF') || (a.mime === 'image/png' && magic === '89504e47') || (a.mime === 'image/jpeg' && magic.startsWith('ffd8ff'));
      if (!okMagic) throw L.bad(`Le contenu de « ${a.filename} » ne correspond pas à son type`);
      await c.query('INSERT INTO quote_attachments(quote_id,filename,mime,data,size) VALUES ($1,$2,$3,$4,$5)', [quote.id, a.filename.replace(/[^\w.\- ]/g, '_'), a.mime, buf, buf.length]);
    }
    await L.notify(req.user.id, 'quote', `Demande de devis ${number} reçue`, 'Notre équipe vous répond sous 24 h ouvrées.', `/compte/devis/${quote.id}`, c);
    const { rows: staff } = await c.query("SELECT id FROM users WHERE role IN ('admin','manager') AND is_active");
    for (const s of staff) await L.notify(s.id, 'admin', `Nouvelle demande de devis ${number}`, b.project_title, `/admin/devis/${quote.id}`, c);
    return quote;
  });
  res.status(201).json({ quote: q });
}));
r.get('/quotes', L.wrap(async (req, res) => {
  const { rows } = await query('SELECT id,number,status,project_title,total,valid_until,created_at,order_id FROM quotes WHERE user_id=$1 ORDER BY id DESC', [req.user.id]);
  res.json({ quotes: rows });
}));
async function ownQuote(req) {
  const { rows: [q] } = await query('SELECT * FROM quotes WHERE id=$1', [req.params.id]);
  if (!q || (q.user_id !== req.user.id && !L.isStaff(req.user))) throw L.notFound('Devis introuvable');
  return q;
}
r.get('/quotes/:id', L.wrap(async (req, res) => {
  const q = await ownQuote(req);
  const [items, att] = await Promise.all([query('SELECT * FROM quote_items WHERE quote_id=$1 ORDER BY id', [q.id]), query('SELECT id,filename,mime,size FROM quote_attachments WHERE quote_id=$1', [q.id])]);
  const hide = !L.isStaff(req.user) && !['sent', 'accepted', 'declined', 'expired', 'converted'].includes(q.status);
  res.json({ quote: hide ? { ...q, subtotal: 0, discount: 0, transport_fee: 0, total: 0, admin_notes: null } : q, items: items.rows.map(i => hide ? { ...i, unit_price: 0, line_total: 0 } : i), attachments: att.rows });
}));
r.get('/quotes/:id/pdf', L.wrap(async (req, res) => {
  const q = await ownQuote(req);
  if (!L.isStaff(req.user) && !['sent', 'accepted', 'converted', 'declined', 'expired'].includes(q.status)) throw L.conflict('Le devis n\'est pas encore établi');
  const [items, cust] = await Promise.all([query('SELECT * FROM quote_items WHERE quote_id=$1 ORDER BY id', [q.id]), query('SELECT full_name,email,phone,company_name FROM users WHERE id=$1', [q.user_id])]);
  const buf = await pdf.quotePdf({ quote: q, items: items.rows, customer: cust.rows[0] });
  res.type('application/pdf').set('Content-Disposition', `inline; filename="${q.number}.pdf"`).send(buf);
}));
r.get('/quotes/:id/attachments/:aid', L.wrap(async (req, res) => {
  const q = await ownQuote(req);
  const { rows: [a] } = await query('SELECT * FROM quote_attachments WHERE id=$1 AND quote_id=$2', [req.params.aid, q.id]);
  if (!a) throw L.notFound();
  res.type(a.mime).set('Content-Disposition', `inline; filename="${a.filename}"`).set('X-Content-Type-Options', 'nosniff').send(a.data);
}));
r.post('/quotes/:id/decline', L.wrap(async (req, res) => {
  const q = await ownQuote(req);
  if (q.user_id !== req.user.id || q.status !== 'sent') throw L.conflict('Action impossible');
  await query("UPDATE quotes SET status='declined', responded_at=now() WHERE id=$1", [q.id]);
  res.json({ ok: true });
}));
// Acceptation = transformation en commande (prix du devis figés)
r.post('/quotes/:id/accept', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ address_id: z.number().int().positive(), plan: z.enum(['full', 'deposit']).default('full'), deposit_pct: z.number().int().min(10).max(90).optional() }), req.body);
  const order = await tx(async c => {
    const { rows: [q] } = await c.query('SELECT * FROM quotes WHERE id=$1 AND user_id=$2 FOR UPDATE', [req.params.id, req.user.id]);
    if (!q) throw L.notFound('Devis introuvable');
    if (q.status !== 'sent') throw L.conflict('Ce devis ne peut pas être accepté');
    if (q.valid_until && new Date(q.valid_until) < new Date()) { await c.query("UPDATE quotes SET status='expired' WHERE id=$1", [q.id]); throw L.conflict('Ce devis a expiré'); }
    const { rows: items } = await c.query('SELECT qi.*, p.* , qi.quantity AS q_qty, qi.unit_price AS q_price FROM quote_items qi JOIN products p ON p.id=qi.product_id WHERE qi.quote_id=$1', [q.id]);
    const { rowCount } = await c.query('SELECT 1 FROM quote_items WHERE quote_id=$1 AND product_id IS NULL', [q.id]);
    if (rowCount) throw L.conflict('Ce devis contient des lignes hors catalogue : contactez-nous pour finaliser la commande');
    const lines = items.map(i => ({ ...buildLine({ ...i, id: i.product_id, name: i.name }, i.q_qty, req.user, [], i.q_price), unit: i.unit }));
    const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
    const order = await orders.placeOrder(c, req.user, { lines, subtotal, discount: q.discount, promo: null, addressId: b.address_id, plan: b.plan, depositPct: b.deposit_pct, quoteId: q.id, deliveryFeeOverride: q.transport_fee });
    await c.query("UPDATE quotes SET status='converted', responded_at=now(), order_id=$1 WHERE id=$2", [order.id, q.id]);
    return order;
  });
  res.status(201).json({ order });
}));

// ───────── Favoris / notifications / réclamations ─────────
r.get('/favorites', L.wrap(async (req, res) => {
  const { rows } = await query(`SELECT p.id,p.name,p.slug,p.price,p.unit,(SELECT url FROM product_images i WHERE i.product_id=p.id ORDER BY sort_order LIMIT 1) AS image
    FROM favorites f JOIN products p ON p.id=f.product_id WHERE f.user_id=$1 AND p.is_active ORDER BY f.created_at DESC`, [req.user.id]);
  res.json({ favorites: rows });
}));
r.put('/favorites/:productId', L.wrap(async (req, res) => {
  await query('INSERT INTO favorites(user_id,product_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, req.params.productId]); res.json({ ok: true });
}));
r.delete('/favorites/:productId', L.wrap(async (req, res) => {
  await query('DELETE FROM favorites WHERE user_id=$1 AND product_id=$2', [req.user.id, req.params.productId]); res.json({ ok: true });
}));

r.get('/notifications', L.wrap(async (req, res) => {
  const { rows } = await query('SELECT id,type,title,body,link,read_at,created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [req.user.id]);
  res.json({ notifications: rows });
}));
r.post('/notifications/read', L.wrap(async (req, res) => {
  await query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user.id]); res.json({ ok: true });
}));

r.get('/complaints', L.wrap(async (req, res) => {
  const { rows } = await query('SELECT c.*, o.number AS order_number FROM complaints c LEFT JOIN orders o ON o.id=c.order_id WHERE c.user_id=$1 ORDER BY c.id DESC', [req.user.id]);
  res.json({ complaints: rows });
}));
r.post('/complaints', L.wrap(async (req, res) => {
  const b = L.parse(z.object({ order_id: z.number().int().positive().optional(), subject: z.string().trim().min(3).max(150), message: z.string().trim().min(10).max(3000) }), req.body);
  if (b.order_id) { const { rowCount } = await query('SELECT 1 FROM orders WHERE id=$1 AND user_id=$2', [b.order_id, req.user.id]); if (!rowCount) throw L.notFound('Commande introuvable'); }
  const { rows: [c] } = await query('INSERT INTO complaints(user_id,order_id,subject,message) VALUES ($1,$2,$3,$4) RETURNING *', [req.user.id, b.order_id || null, b.subject, b.message]);
  res.status(201).json({ complaint: c });
}));

r.get('/dashboard', L.wrap(async (req, res) => {
  const { rows: [s] } = await query(`SELECT count(*)::int AS orders, COALESCE(sum(total) FILTER (WHERE status NOT IN ('cancelled','refunded')),0)::bigint AS spent,
      count(*) FILTER (WHERE status IN ('paid','confirmed','preparing','ready_to_ship','out_for_delivery'))::int AS in_progress FROM orders WHERE user_id=$1`, [req.user.id]);
  res.json({ stats: s, loyalty_points: req.user.loyalty_points, point_value: config.loyalty.pointValueFcfa });
}));

// Récurrence : recommander une commande passée (ajoute au panier)
r.post('/orders/:id/reorder', L.wrap(async (req, res) => {
  const o = await loadOrder(req, req.params.id);
  const { rows } = await query('SELECT oi.product_id, oi.quantity FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE oi.order_id=$1 AND p.is_active AND NOT p.quote_only', [o.id]);
  for (const i of rows) await query(`INSERT INTO cart_items(user_id,product_id,quantity) VALUES ($1,$2,$3) ON CONFLICT (user_id,product_id) DO UPDATE SET quantity=EXCLUDED.quantity`, [req.user.id, i.product_id, i.quantity]);
  res.json({ added: rows.length });
}));

module.exports = r;
