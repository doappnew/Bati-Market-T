const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let C; // catalogue de test
let customer, pro, admin, manager, driver;
let cust, proC, adm, mgr, drv;

before(async () => {
  await H.resetDb();
  C = await H.seedCatalog();
  await H.makeUser('client@t.test'); await H.makeUser('pro@t.test', 'pro', { pro_status: 'approved', company: 'Pro SARL' });
  await H.makeUser('admin@t.test', 'admin'); await H.makeUser('mgr@t.test', 'manager'); const d = await H.makeUser('driver@t.test', 'driver');
  await H.query("INSERT INTO carriers(user_id,name,vehicle,max_weight_kg) VALUES ($1,'Livreur Test','camionnette',5000)", [d.id]);
  [cust, proC, adm, mgr, drv] = await Promise.all(['client@t.test', 'pro@t.test', 'admin@t.test', 'mgr@t.test', 'driver@t.test'].map(H.login));
});
after(async () => { await H.pool.end(); });

const addToCart = (c, pid, qty) => c.put('/api/cart/items', { product_id: pid, quantity: qty });
async function placeOrder(c, items, extra = {}) {
  const addr = await H.makeAddress(c, C.zone.id);
  for (const [pid, q] of items) { const r = await addToCart(c, pid, q); assert.equal(r.status, 200, JSON.stringify(r.body)); }
  const r = await c.post('/api/orders', { address_id: addr.id, ...extra });
  return { r, addr };
}
async function payOrder(orderId, c = cust) {
  const init = await c.post('/api/payments/initiate', { order_id: orderId, provider: 'mock', method: 'card' });
  assert.equal(init.status, 201, JSON.stringify(init.body));
  H.mock.state.results[init.body.reference] = { status: 'succeeded', amount: init.body.amount, method: 'card', raw: {} };
  const wh = await c.raw.post('/api/payments/webhook/mock').set('x-test-signature', 'valid').send({ reference: init.body.reference });
  assert.equal(wh.status, 200);
  return init.body;
}

describe('authentification', () => {
  test('inscription refuse un mot de passe faible et accepte un valide', async () => {
    const c = H.client();
    assert.equal((await c.post('/api/auth/register', { email: 'a@t.test', password: 'abc', full_name: 'Aaa Bbb' })).status, 400);
    const ok = await c.post('/api/auth/register', { email: 'new@t.test', password: 'Abcdef12', full_name: 'Nouveau Client' });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.user.role, 'customer');
    assert.equal((await c.get('/api/auth/me')).body.user.email, 'new@t.test');
    assert.equal((await H.client().post('/api/auth/register', { email: 'new@t.test', password: 'Abcdef12', full_name: 'Doublon' })).status, 409);
  });
  test('compte pro: statut en attente => pas de prix pro', async () => {
    const c = H.client();
    const r = await c.post('/api/auth/register', { email: 'prowait@t.test', password: 'Abcdef12', full_name: 'Pro Attente', account_type: 'pro', company_name: 'BTP SA' });
    assert.equal(r.body.user.pro_status, 'pending');
    const p = await c.get('/api/products/cim1');
    assert.equal(p.body.product.pro_price, undefined);
  });
  test('verrouillage après 5 échecs', async () => {
    await H.makeUser('lock@t.test'); const c = H.client();
    for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/auth/login', { email: 'lock@t.test', password: 'faux' + i })).status, 401);
    assert.equal((await c.post('/api/auth/login', { email: 'lock@t.test', password: 'Passw0rdTest' })).status, 423);
  });
  test('CSRF: écriture sans en-tête refusée', async () => {
    const r = await H.client().raw.post('/api/auth/logout');
    assert.equal(r.status, 403);
  });
  test('routes protégées', async () => {
    assert.equal((await H.client().get('/api/cart')).status, 401);
    assert.equal((await cust.get('/api/admin/stats')).status, 403);
    assert.equal((await cust.get('/api/admin/orders')).status, 403);
    assert.equal((await mgr.get('/api/admin/audit')).status, 403);
    assert.equal((await adm.get('/api/admin/audit')).status, 200);
  });
});

describe('catalogue et prix', () => {
  test('recherche par nom, référence, marque + tri', async () => {
    const c = H.client();
    assert.equal((await c.get('/api/products?q=CPJ')).body.total, 1);
    assert.equal((await c.get('/api/products?q=RARE1')).body.total, 1);
    assert.equal((await c.get('/api/products?q=dangote')).body.total, 4);
    const asc = (await c.get('/api/products?sort=price_asc')).body.products.map(p => p.price);
    assert.deepEqual(asc, [...asc].sort((a, b) => a - b));
    assert.equal((await c.get('/api/products?category=ciment&min_price=5000&max_price=7000')).body.total, 1);
    assert.equal((await c.get('/api/products?q=%27%3B%20DROP%20TABLE%20users%3B--')).status, 200);
  });
  test('prix pro et prix de gros appliqués côté serveur', async () => {
    await addToCart(cust, C.ciment.id, 10); assert.equal((await cust.get('/api/cart')).body.items[0].unit_price, 6000);
    await addToCart(cust, C.ciment.id, 60); assert.equal((await cust.get('/api/cart')).body.items[0].unit_price, 5000);
    await addToCart(proC, C.ciment.id, 10); assert.equal((await proC.get('/api/cart')).body.items[0].unit_price, 5500);
    await cust.delete('/api/cart'); await proC.delete('/api/cart');
  });
  test('produit sur devis non achetable', async () => {
    assert.equal((await addToCart(cust, C.devis.id, 1)).status, 400);
  });
});

describe('commande, stock et paiement', () => {
  let order;
  test('commande: calculs, réservation de stock, promo, livraison', async () => {
    const before = await H.stockOf(C.fer.id);
    const { r } = await placeOrder(cust, [[C.fer.id, 10]], { promo_code: 'PROMO10' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    order = r.body.order;
    // 10 × 4500 = 45000 ; remise 10 % = 4500 ; livraison 3000 + ceil(0/100)... poids 10×50 kg = 500 kg => 5 tranches × 1000
    assert.equal(order.subtotal, 45000); assert.equal(order.discount, 4500); assert.equal(order.delivery_fee, 3000 + 5 * 1000);
    assert.equal(order.total, 45000 - 4500 + 8000); assert.equal(order.status, 'pending_payment');
    const after = await H.stockOf(C.fer.id);
    assert.equal(after.r, before.r + 10); assert.equal(after.q, before.q);
    assert.equal((await cust.get('/api/cart')).body.items.length, 0, 'panier vidé');
  });
  test('un code promo invalide est refusé sans créer de commande', async () => {
    const addr = await H.makeAddress(cust, C.zone.id); await addToCart(cust, C.fer.id, 1);
    const r = await cust.post('/api/orders', { address_id: addr.id, promo_code: 'FAUX' });
    assert.equal(r.status, 400); await cust.delete('/api/cart');
  });
  test('impossible de vendre plus que le stock (pas de survente concurrente)', async () => {
    const a = await H.makeUser('race1@t.test'), b = await H.makeUser('race2@t.test');
    const [c1, c2] = await Promise.all([H.login(a.email), H.login(b.email)]);
    const ad1 = await H.makeAddress(c1, C.zone.id), ad2 = await H.makeAddress(c2, C.zone.id);
    await addToCart(c1, C.rare.id, 1); await addToCart(c2, C.rare.id, 1);
    const [r1, r2] = await Promise.all([c1.post('/api/orders', { address_id: ad1.id }), c2.post('/api/orders', { address_id: ad2.id })]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
    const s = await H.stockOf(C.rare.id); assert.equal(s.r, 1); assert.equal(s.q, 1);
  });
  test('paiement non configuré refusé; aucun paiement fictif possible', async () => {
    const r = await cust.post('/api/payments/initiate', { order_id: order.id, provider: 'cinetpay' });
    assert.equal(r.status, 400);
    assert.equal((await cust.get(`/api/orders/${order.id}`)).body.order.payment_status, 'unpaid');
  });
  test('webhook: signature invalide => rejeté, commande inchangée', async () => {
    const init = await cust.post('/api/payments/initiate', { order_id: order.id, provider: 'mock' });
    H.mock.state.results[init.body.reference] = { status: 'succeeded', amount: init.body.amount, raw: {} };
    const bad = await cust.raw.post('/api/payments/webhook/mock').set('x-test-signature', 'forgee').send({ reference: init.body.reference });
    assert.equal(bad.status, 401);
    assert.equal((await cust.get(`/api/orders/${order.id}`)).body.order.payment_status, 'unpaid');
    const ev = await H.query("SELECT signature_ok FROM payment_events ORDER BY id DESC LIMIT 1"); assert.equal(ev.rows[0].signature_ok, false);
  });
  test('webhook signé mais prestataire dit « en attente » => rien ne change', async () => {
    const { rows: [p] } = await H.query("SELECT reference FROM payments WHERE order_id=$1 AND status='pending'", [order.id]);
    H.mock.state.results[p.reference] = { status: 'pending', raw: {} };
    await cust.raw.post('/api/payments/webhook/mock').set('x-test-signature', 'valid').send({ reference: p.reference });
    assert.equal((await cust.get(`/api/orders/${order.id}`)).body.order.payment_status, 'unpaid');
  });
  test('montant incohérent => paiement refusé', async () => {
    const { rows: [p] } = await H.query("SELECT reference,amount FROM payments WHERE order_id=$1 AND status='pending'", [order.id]);
    H.mock.state.results[p.reference] = { status: 'succeeded', amount: p.amount - 1000, raw: {} };
    await cust.raw.post('/api/payments/webhook/mock').set('x-test-signature', 'valid').send({ reference: p.reference });
    const o = (await cust.get(`/api/orders/${order.id}`)).body; assert.equal(o.order.payment_status, 'unpaid');
    assert.equal(o.payments.find(x => x.reference === p.reference).status, 'failed');
  });
  test('paiement confirmé serveur: commande payée, facture, reçu, grand livre; webhook rejoué = idempotent', async () => {
    const pay = await payOrder(order.id);
    await cust.raw.post('/api/payments/webhook/mock').set('x-test-signature', 'valid').send({ reference: pay.reference }); // rejeu
    const o = (await cust.get(`/api/orders/${order.id}`)).body;
    assert.equal(o.order.status, 'paid'); assert.equal(o.order.payment_status, 'paid'); assert.equal(o.order.amount_paid, order.total);
    assert.ok(o.invoice.number.startsWith('FAC-'));
    const { rows: led } = await H.query("SELECT sum(amount)::int AS s FROM ledger_entries WHERE order_id=$1 AND account='revenue'", [order.id]); assert.equal(led[0].s, order.total);
    const inv = await cust.get(`/api/orders/${order.id}/invoice.pdf`); assert.equal(inv.status, 200); assert.match(inv.headers['content-type'], /pdf/);
    const rec = await cust.get(`/api/payments/${pay.reference}/receipt.pdf`); assert.equal(rec.status, 200);
    assert.equal((await H.client().get(`/api/orders/${order.id}/invoice.pdf`)).status, 401);
  });
  test('un autre client ne voit pas la commande', async () => {
    const other = await H.login('race1@t.test'); assert.equal((await other.get(`/api/orders/${order.id}`)).status, 404);
  });
  test('cycle de vie: affectation, expédition (sortie de stock), livraison par code, points', async () => {
    const s0 = await H.stockOf(C.fer.id);
    assert.equal((await adm.post(`/api/admin/orders/${order.id}/status`, { status: 'out_for_delivery' })).status, 409, 'transition directe interdite');
    for (const st of ['confirmed', 'preparing', 'ready_to_ship']) assert.equal((await adm.post(`/api/admin/orders/${order.id}/status`, { status: st })).status, 200);
    assert.equal((await adm.post(`/api/admin/orders/${order.id}/status`, { status: 'out_for_delivery' })).status, 409, 'sans transporteur');
    const carrier = (await adm.get('/api/admin/carriers')).body.carriers[0];
    const dl = await adm.post(`/api/admin/orders/${order.id}/delivery`, { carrier_id: carrier.id }); assert.equal(dl.status, 201, JSON.stringify(dl.body));
    assert.equal((await adm.post(`/api/admin/orders/${order.id}/status`, { status: 'out_for_delivery' })).status, 200);
    const s1 = await H.stockOf(C.fer.id); assert.equal(s1.q, s0.q - 10); assert.equal(s1.r, s0.r - 10);
    const mine = (await drv.get('/api/admin/driver/deliveries')).body.deliveries; assert.equal(mine.length, 1);
    assert.equal((await drv.post(`/api/admin/deliveries/${mine[0].id}/status`, { status: 'delivered', code: 'FAUX00' })).status, 400);
    const detail = await cust.get(`/api/orders/${order.id}`); assert.ok(detail.body.confirmation_code);
    const done = await drv.post(`/api/admin/deliveries/${mine[0].id}/status`, { status: 'delivered', code: detail.body.confirmation_code });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const fin = (await cust.get(`/api/orders/${order.id}`)).body; assert.equal(fin.order.status, 'delivered'); assert.ok(fin.order.points_earned > 0);
    const track = await H.client().get(`/api/track/${dl.body.delivery.tracking_code}`); assert.equal(track.status, 200); assert.equal(track.body.delivery.city, 'Cotonou');
  });
  test('réconciliation sans anomalie', async () => {
    const r = await adm.get('/api/admin/payments/reconcile'); assert.equal(r.status, 200); assert.deepEqual(r.body.issues, []);
  });
});

describe('annulation, expiration, remboursement', () => {
  test('annulation client libère le stock', async () => {
    const s0 = await H.stockOf(C.ciment.id);
    const { r } = await placeOrder(cust, [[C.ciment.id, 20]]); assert.equal(r.status, 201);
    assert.equal((await H.stockOf(C.ciment.id)).r, s0.r + 20);
    assert.equal((await cust.post(`/api/orders/${r.body.order.id}/cancel`)).status, 200);
    assert.equal((await H.stockOf(C.ciment.id)).r, s0.r);
  });
  test('commande impayée expirée libère le stock', async () => {
    const s0 = await H.stockOf(C.ciment.id);
    const { r } = await placeOrder(cust, [[C.ciment.id, 5]]);
    await H.query("UPDATE orders SET created_at = now() - interval '2 days' WHERE id=$1", [r.body.order.id]);
    const x = await adm.post('/api/admin/maintenance/expire-orders'); assert.equal(x.body.expired, 1);
    assert.equal((await H.stockOf(C.ciment.id)).r, s0.r);
    assert.equal((await H.query('SELECT status FROM orders WHERE id=$1', [r.body.order.id])).rows[0].status, 'cancelled');
  });
  test('remboursement partiel puis total: grand livre, stock et statut cohérents', async () => {
    const { r } = await placeOrder(cust, [[C.ciment.id, 4]]); const o = r.body.order;
    await payOrder(o.id);
    const s0 = await H.stockOf(C.ciment.id);
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/refund`, { amount: o.total + 1, reason: 'trop' })).status, 400);
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/refund`, { amount: 1000, reason: 'Geste commercial' })).status, 201);
    assert.equal((await H.query('SELECT status FROM orders WHERE id=$1', [o.id])).rows[0].status, 'paid');
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/refund`, { reason: 'Annulation' })).status, 201);
    const row = (await H.query('SELECT status,payment_status,amount_refunded FROM orders WHERE id=$1', [o.id])).rows[0];
    assert.deepEqual(row, { status: 'refunded', payment_status: 'refunded', amount_refunded: o.total });
    assert.equal((await H.stockOf(C.ciment.id)).r, s0.r - 4, 'réservation libérée');
    assert.deepEqual((await adm.get('/api/admin/payments/reconcile')).body.issues, []);
    assert.equal((await mgr.get('/api/admin/payments')).status, 200);
  });
  test('encaissement manuel (espèces) tracé dans l\'audit; dépassement refusé', async () => {
    const { r } = await placeOrder(cust, [[C.fer.id, 2]]); const o = r.body.order;
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/payments`, { amount: o.total + 1, method: 'cash' })).status, 400);
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/payments`, { amount: o.total, method: 'cash' })).status, 201);
    assert.equal((await H.query('SELECT payment_status FROM orders WHERE id=$1', [o.id])).rows[0].payment_status, 'paid');
    const { rowCount } = await H.query("SELECT 1 FROM audit_logs WHERE action='payment.manual' AND entity_id=$1", [String(o.id)]); assert.equal(rowCount, 1);
  });
});

describe('professionnels, acompte et devis', () => {
  test('acompte réservé aux pros; acompte puis solde', async () => {
    const addr = await H.makeAddress(cust, C.zone.id); await addToCart(cust, C.fer.id, 1);
    assert.equal((await cust.post('/api/orders', { address_id: addr.id, plan: 'deposit', deposit_pct: 30 })).status, 403); await cust.delete('/api/cart');
    const { r } = await placeOrder(proC, [[C.fer.id, 20]], { plan: 'deposit', deposit_pct: 30 }); assert.equal(r.status, 201, JSON.stringify(r.body));
    const o = r.body.order;
    const dep = await payOrder(o.id, proC); assert.equal(dep.purpose, 'deposit'); assert.equal(dep.amount, Math.ceil(o.total * 0.3));
    let st = (await proC.get(`/api/orders/${o.id}`)).body.order; assert.equal(st.payment_status, 'partial'); assert.equal(st.status, 'paid');
    await adm.post(`/api/admin/orders/${o.id}/status`, { status: 'confirmed' }); await adm.post(`/api/admin/orders/${o.id}/status`, { status: 'preparing' }); await adm.post(`/api/admin/orders/${o.id}/status`, { status: 'ready_to_ship' });
    const car = (await adm.get('/api/admin/carriers')).body.carriers[0]; await adm.post(`/api/admin/orders/${o.id}/delivery`, { carrier_id: car.id });
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/status`, { status: 'out_for_delivery' })).status, 409, 'solde impayé');
    const bal = await payOrder(o.id, proC); assert.equal(bal.purpose, 'balance'); assert.equal(bal.amount, o.total - dep.amount);
    st = (await proC.get(`/api/orders/${o.id}`)).body.order; assert.equal(st.payment_status, 'paid');
    assert.equal((await adm.post(`/api/admin/orders/${o.id}/status`, { status: 'out_for_delivery' })).status, 200);
  });
  test('devis: demande → chiffrage → envoi → PDF → acceptation → commande', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const bad = await proC.post('/api/quotes', { project_title: 'Villa R+1', items: [{ product_id: C.ciment.id, quantity: 200 }], attachments: [{ filename: 'x.png', mime: 'image/png', data: Buffer.from('pas une image').toString('base64') }] });
    assert.equal(bad.status, 400);
    const q = await proC.post('/api/quotes', { project_title: 'Villa R+1', project_description: 'Fondations', items: [{ product_id: C.ciment.id, quantity: 200 }, { product_id: C.fer.id, quantity: 30 }], attachments: [{ filename: 'plan.png', mime: 'image/png', data: png.toString('base64') }] });
    assert.equal(q.status, 201, JSON.stringify(q.body)); const qid = q.body.quote.id; assert.match(q.body.quote.number, /^DEV-/);
    assert.equal((await proC.post(`/api/quotes/${qid}/accept`, { address_id: 1 })).status, 409, 'pas encore envoyé');
    assert.equal((await adm.post(`/api/admin/quotes/${qid}/send`)).status, 409, 'prix absents');
    const det = (await adm.get(`/api/admin/quotes/${qid}`)).body;
    const put = await adm.put(`/api/admin/quotes/${qid}`, { items: det.items.map(i => ({ id: i.id, quantity: i.quantity, unit_price: i.product_id === C.ciment.id ? 4800 : 4000 })), transport_fee: 25000, discount: 10000, valid_days: 10 });
    assert.equal(put.status, 200, JSON.stringify(put.body)); assert.equal(put.body.quote.total, 200 * 4800 + 30 * 4000 - 10000 + 25000);
    assert.equal((await proC.get(`/api/quotes/${qid}/pdf`)).status, 409, 'prix cachés avant envoi');
    assert.equal((await adm.post(`/api/admin/quotes/${qid}/send`)).status, 200);
    const pdf = await proC.get(`/api/quotes/${qid}/pdf`); assert.equal(pdf.status, 200); assert.match(pdf.headers['content-type'], /pdf/);
    const addr = await H.makeAddress(proC, C.zone.id);
    const acc = await proC.post(`/api/quotes/${qid}/accept`, { address_id: addr.id }); assert.equal(acc.status, 201, JSON.stringify(acc.body));
    assert.equal(acc.body.order.total, put.body.quote.total); assert.equal(acc.body.order.delivery_fee, 25000);
    assert.equal((await proC.post(`/api/quotes/${qid}/accept`, { address_id: addr.id })).status, 409, 'une seule conversion');
    assert.equal((await H.query('SELECT status FROM quotes WHERE id=$1', [qid])).rows[0].status, 'converted');
  });
  test('validation pro par l\'admin donne accès aux tarifs', async () => {
    const u = await H.makeUser('pro2@t.test', 'pro', { pro_status: 'pending', company: 'X' });
    const c = await H.login('pro2@t.test');
    assert.equal((await c.get('/api/products/cim1')).body.product.pro_price, undefined);
    assert.equal((await mgr.patch(`/api/admin/users/${u.id}`, { pro_status: 'approved' })).status, 200);
    assert.equal((await c.get('/api/products/cim1')).body.product.pro_price, 5500);
    assert.equal((await mgr.patch(`/api/admin/users/${u.id}`, { role: 'admin' })).status, 403, 'un manager ne change pas les rôles');
  });
});

describe('administration', () => {
  test('statistiques et exports', async () => {
    const s = await adm.get('/api/admin/stats'); assert.equal(s.status, 200);
    assert.ok(s.body.kpi.revenue > 0); assert.ok(s.body.kpi.total_orders >= 5); assert.ok(Array.isArray(s.body.series));
    const csv = await adm.get('/api/admin/reports/sales.csv'); assert.equal(csv.status, 200); assert.match(csv.headers['content-type'], /csv/); assert.match(csv.text, /Commande;Date/);
  });
  test('produits: création, doublon SKU, désactivation', async () => {
    const body = { sku: 'NEW1', name: 'Nouveau produit', category_id: 2, price: 1000, unit: 'piece', images: ['/img/x.svg'], tiers: [{ min_qty: 10, price: 900 }] };
    const ok = await adm.post('/api/admin/products', body); assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await adm.post('/api/admin/products', body)).status, 409);
    assert.equal((await adm.post('/api/admin/products', { ...body, sku: 'NEW2', price: -5 })).status, 400);
    assert.equal((await cust.post('/api/admin/products', { ...body, sku: 'NEW3' })).status, 403);
    assert.equal((await adm.delete(`/api/admin/products/${ok.body.product.id}`)).status, 200);
    assert.equal((await H.client().get(`/api/products/${ok.body.product.slug}`)).status, 404);
  });
  test('stock: entrée, sortie, inventaire; pas de stock négatif ni sous le réservé', async () => {
    const wh = C.warehouse; const base = await H.stockOf(C.fer.id);
    assert.equal((await mgr.post('/api/admin/stock/movements', { product_id: C.fer.id, warehouse_id: wh, kind: 'in', quantity: 50, reason: 'Réception' })).status, 201);
    assert.equal((await H.stockOf(C.fer.id)).q, base.q + 50);
    assert.equal((await mgr.post('/api/admin/stock/movements', { product_id: C.fer.id, warehouse_id: wh, kind: 'out', quantity: 99999 })).status, 409);
    assert.equal((await mgr.post('/api/admin/stock/movements', { product_id: C.rare.id, warehouse_id: wh, kind: 'inventory', quantity: 0 })).status, 409, 'réservé par une commande');
    assert.equal((await mgr.post('/api/admin/stock/movements', { product_id: C.fer.id, warehouse_id: wh, kind: 'inventory', quantity: 70 })).status, 201);
    assert.equal((await H.stockOf(C.fer.id)).q, 70);
    assert.ok((await mgr.get('/api/admin/stock/movements?product_id=' + C.fer.id)).body.movements.length >= 2);
  });
  test('catégories, zones et promotions administrables sans intervention technique', async () => {
    const cat = await adm.post('/api/admin/categories', { name: 'Isolation', parent_id: null }); assert.equal(cat.status, 201);
    assert.equal((await adm.post('/api/admin/categories', { name: 'Laine de verre', parent_id: cat.body.category.id })).status, 201);
    assert.ok((await H.client().get('/api/categories')).body.categories.some(c => c.slug === 'isolation' && c.children.length === 1));
    assert.equal((await adm.post('/api/admin/zones', { name: 'Zone Test', city: 'Test', base_fee: 1000 })).status, 201);
    assert.equal((await adm.post('/api/admin/promotions', { code: 'ETE20', label: '20 %', kind: 'percent', value: 20 })).status, 201);
    assert.equal((await adm.post('/api/admin/promotions', { code: 'TROP', label: 'x', kind: 'percent', value: 95 })).status, 400);
  });
});
