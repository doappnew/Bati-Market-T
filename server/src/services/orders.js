const crypto = require('crypto');
const { tx } = require('../db');
const { bad, conflict, notFound, notify, audit, fcfa } = require('../lib');
const { priceFor, deliveryFee, validatePromo } = require('./pricing');
const stock = require('./stock');
const config = require('../config');

const ORDER_STATUSES = ['pending_payment', 'payment_in_progress', 'paid', 'confirmed', 'preparing', 'ready_to_ship',
  'out_for_delivery', 'delivered', 'cancelled', 'refunded', 'disputed'];

// Transitions autorisées côté administration (les statuts de paiement sont posés par le module paiements).
const ADMIN_TRANSITIONS = {
  paid: ['confirmed', 'cancelled', 'disputed'],
  confirmed: ['preparing', 'cancelled', 'disputed'],
  preparing: ['ready_to_ship', 'cancelled', 'disputed'],
  ready_to_ship: ['out_for_delivery', 'disputed'],
  out_for_delivery: ['delivered', 'disputed'],
  delivered: ['disputed'],
  disputed: ['confirmed', 'preparing', 'cancelled', 'delivered'],
  pending_payment: ['cancelled'],
  payment_in_progress: ['cancelled'],
};

const nextNumber = async (client, seq, prefix) => {
  const { rows } = await client.query(`SELECT nextval('${seq}') AS n`);
  return `${prefix}-${new Date().getFullYear()}-${String(rows[0].n).padStart(6, '0')}`;
};

async function history(client, orderId, status, note, userId) {
  await client.query('INSERT INTO order_status_history(order_id,status,note,user_id) VALUES ($1,$2,$3,$4)', [orderId, status, note || null, userId || null]);
}

// Construit les lignes de commande à partir du panier du client (prix recalculés côté serveur).
async function cartLines(client, user) {
  const { rows } = await client.query(
    `SELECT c.quantity, p.* FROM cart_items c JOIN products p ON p.id = c.product_id
      WHERE c.user_id=$1 ORDER BY c.updated_at`, [user.id]);
  const lines = [];
  for (const p of rows) {
    const { rows: tiers } = await client.query('SELECT min_qty, price FROM price_tiers WHERE product_id=$1', [p.id]);
    lines.push(buildLine(p, p.quantity, user, tiers));
  }
  return lines;
}

function buildLine(p, quantity, user, tiers, fixedPrice) {
  if (!p.is_active) throw conflict(`Le produit « ${p.name} » n'est plus disponible`);
  if (p.quote_only && fixedPrice == null) throw bad(`« ${p.name} » est vendu sur devis uniquement`);
  if (quantity < p.min_qty) throw bad(`Quantité minimale pour « ${p.name} » : ${p.min_qty}`);
  const pr = fixedPrice != null ? { price: fixedPrice, kind: 'quote' } : priceFor(p, quantity, user, tiers);
  return {
    product_id: p.id, vendor_id: p.vendor_id, name: p.name, sku: p.sku, unit: p.unit, quantity,
    unit_price: pr.price, price_kind: pr.kind, line_total: pr.price * quantity,
    weight: Number(p.weight_kg || 0) * quantity, name_ref: p.name,
  };
}

async function loadZone(client, userId, addressId) {
  const { rows } = await client.query(
    `SELECT a.*, z.id AS zid, z.base_fee, z.per_kg_fee, z.free_above, z.name AS zone_name, z.is_active AS zone_active
       FROM addresses a LEFT JOIN delivery_zones z ON z.id = a.zone_id WHERE a.id=$1 AND a.user_id=$2`, [addressId, userId]);
  const a = rows[0];
  if (!a) throw bad('Adresse de livraison introuvable');
  if (!a.zid || !a.zone_active) throw bad('Cette adresse n\'est pas dans une zone de livraison desservie');
  return a;
}

// Aperçu des montants (utilisé par le panier et le tunnel de commande).
async function quoteTotals(client, user, { addressId, promoCode }) {
  const lines = await cartLines(client, user);
  const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
  const { discount, promo } = await validatePromo(client, promoCode, subtotal, user);
  let fee = 0, zone = null;
  if (addressId) {
    zone = await loadZone(client, user.id, addressId);
    fee = deliveryFee(zone, subtotal - discount, lines.reduce((s, l) => s + l.weight, 0));
  }
  return { lines, subtotal, discount, promo, delivery_fee: fee, total: subtotal - discount + fee, zone };
}

// Création de commande (panier ou devis accepté). Tout se passe dans UNE transaction.
async function placeOrder(client, user, opts) {
  const { lines, subtotal, discount, promo, addressId, plan = 'full', depositPct, notes, scheduledFor, quoteId } = opts;
  if (!lines.length) throw bad('Le panier est vide');
  const addr = await loadZone(client, user.id, addressId);
  const fee = opts.deliveryFeeOverride != null
    ? opts.deliveryFeeOverride
    : deliveryFee(addr, subtotal - discount, lines.reduce((s, l) => s + l.weight, 0));
  const total = subtotal - discount + fee;
  if (plan === 'deposit') {
    if (!depositPct || depositPct < 10 || depositPct > 90) throw bad('Le pourcentage d\'acompte doit être compris entre 10 et 90');
  }
  const warehouseId = await stock.pickWarehouse(client, lines);
  if (!warehouseId) throw conflict('Stock insuffisant pour finaliser cette commande dans un seul entrepôt');

  const number = await nextNumber(client, 'order_number_seq', 'BM');
  const snapshot = { recipient: addr.recipient, phone: addr.phone, city: addr.city, street: addr.street, landmark: addr.landmark, zone: addr.zone_name, kind: addr.kind, label: addr.label };
  const { rows: [order] } = await client.query(
    `INSERT INTO orders(number,user_id,subtotal,discount,delivery_fee,total,promo_code,address_id,ship_snapshot,zone_id,
                        payment_plan,deposit_pct,notes,scheduled_for,quote_id,warehouse_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [number, user.id, subtotal, discount, fee, total, promo ? promo.code : null, addressId, JSON.stringify(snapshot), addr.zid,
      plan, plan === 'deposit' ? depositPct : null, notes || null, scheduledFor || null, quoteId || null, warehouseId]);

  for (const l of lines) {
    const { rows: [v] } = await client.query('SELECT commission_bp FROM vendors WHERE id=$1', [l.vendor_id]);
    const commission = Math.floor(l.line_total * (v ? v.commission_bp : 0) / 10000);
    await client.query(
      `INSERT INTO order_items(order_id,product_id,vendor_id,name,sku,unit,quantity,unit_price,price_kind,line_total,commission)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [order.id, l.product_id, l.vendor_id, l.name, l.sku, l.unit, l.quantity, l.unit_price, l.price_kind, l.line_total, commission]);
  }
  await stock.reserve(client, order.id, warehouseId, lines, user.id);
  if (promo) await client.query('UPDATE promotions SET used_count = used_count + 1 WHERE id=$1', [promo.id]);
  await history(client, order.id, 'pending_payment', 'Commande créée', user.id);
  await notify(user.id, 'order', `Commande ${number} enregistrée`, `Total : ${fcfa(total)}. Procédez au paiement pour la confirmer.`, `/compte/commandes/${order.id}`, client);
  return order;
}

async function checkoutFromCart(user, body) {
  return tx(async client => {
    const t = await quoteTotals(client, user, body);
    const order = await placeOrder(client, user, { ...t, lines: t.lines, addressId: body.addressId, plan: body.plan, depositPct: body.depositPct, notes: body.notes, scheduledFor: body.scheduledFor });
    await client.query('DELETE FROM cart_items WHERE user_id=$1', [user.id]);
    return order;
  });
}

async function orderItems(client, orderId) {
  const { rows } = await client.query('SELECT product_id, quantity, name FROM order_items WHERE order_id=$1', [orderId]);
  return rows;
}

// Annulation : libère la réservation de stock. Refuse si de l'argent a été encaissé (passer par le remboursement).
async function cancelOrder(client, order, { userId, reason, force = false }) {
  if (!['pending_payment', 'payment_in_progress', 'paid', 'confirmed', 'preparing', 'disputed'].includes(order.status)) {
    throw conflict(`Impossible d'annuler une commande « ${order.status} »`);
  }
  if (order.amount_paid - order.amount_refunded > 0 && !force) {
    throw conflict('Cette commande a été payée : effectuez un remboursement pour l\'annuler');
  }
  const items = await orderItems(client, order.id);
  await stock.release(client, order.id, order.warehouse_id, items, reason || 'Annulation', userId);
  await client.query("UPDATE orders SET status='cancelled', updated_at=now() WHERE id=$1", [order.id]);
  await client.query("UPDATE payments SET status='cancelled' WHERE order_id=$1 AND status='pending'", [order.id]);
  await history(client, order.id, 'cancelled', reason, userId);
  await notify(order.user_id, 'order', `Commande ${order.number} annulée`, reason || null, `/compte/commandes/${order.id}`, client);
}

// Changement de statut par l'administration.
async function adminSetStatus(req, orderId, status, note) {
  return tx(async client => {
    const { rows: [order] } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
    if (!order) throw notFound('Commande introuvable');
    const allowed = ADMIN_TRANSITIONS[order.status] || [];
    if (!allowed.includes(status)) throw conflict(`Transition « ${order.status} » → « ${status} » non autorisée`);
    if (status === 'cancelled') {
      await cancelOrder(client, order, { userId: req.user.id, reason: note || 'Annulée par l\'administration' });
      await audit(req, 'order.cancel', 'order', order.id, { note }, client);
      return;
    }
    if (status === 'out_for_delivery') {
      const { rowCount: hasDelivery } = await client.query("SELECT 1 FROM deliveries WHERE order_id=$1 AND carrier_id IS NOT NULL", [order.id]);
      if (!hasDelivery) throw conflict('Affectez un transporteur avant de lancer la livraison');
      if (order.payment_status !== 'paid') throw conflict('Le solde de la commande doit être réglé avant l\'expédition');
      const items = await orderItems(client, order.id);
      await stock.commitOut(client, order.id, order.warehouse_id, items, req.user.id);
    }
    if (status === 'delivered') await finalizeDelivered(client, order, req.user.id);
    await client.query('UPDATE orders SET status=$1, updated_at=now() WHERE id=$2', [status, order.id]);
    await history(client, order.id, status, note, req.user.id);
    const labels = { confirmed: 'confirmée', preparing: 'en préparation', ready_to_ship: 'prête à expédier', out_for_delivery: 'en cours de livraison', delivered: 'livrée', disputed: 'en litige' };
    await notify(order.user_id, 'order', `Commande ${order.number} ${labels[status] || status}`, note || null, `/compte/commandes/${order.id}`, client);
    await audit(req, 'order.status', 'order', order.id, { from: order.status, to: status, note }, client);
  });
}

async function finalizeDelivered(client, order, userId) {
  await client.query("UPDATE deliveries SET status='delivered', delivered_at=now() WHERE order_id=$1 AND status<>'delivered'", [order.id]);
  const pts = Math.floor(order.total / config.loyalty.pointsPerFcfa);
  if (pts > 0 && !order.points_earned) {
    await client.query('UPDATE users SET loyalty_points = loyalty_points + $1 WHERE id=$2', [pts, order.user_id]);
    await client.query('UPDATE orders SET points_earned=$1 WHERE id=$2', [pts, order.id]);
    await notify(order.user_id, 'loyalty', `+${pts} points de fidélité`, `Merci pour votre commande ${order.number}.`, '/compte', client);
  }
}

// Annule les commandes impayées au-delà de 24 h et rend le stock.
async function expireUnpaid(hours = 24) {
  return tx(async client => {
    const { rows } = await client.query(
      `SELECT * FROM orders WHERE status IN ('pending_payment','payment_in_progress') AND amount_paid = 0
        AND created_at < now() - ($1 || ' hours')::interval FOR UPDATE SKIP LOCKED`, [String(hours)]);
    for (const o of rows) await cancelOrder(client, o, { userId: null, reason: 'Expirée : paiement non reçu' });
    return rows.length;
  });
}

module.exports = { ORDER_STATUSES, ADMIN_TRANSITIONS, cartLines, buildLine, quoteTotals, placeOrder, checkoutFromCart,
  cancelOrder, adminSetStatus, finalizeDelivered, expireUnpaid, history, nextNumber, orderItems, loadZone };
