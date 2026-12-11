const crypto = require('crypto');
const { query, tx } = require('../db');
const { bad, conflict, notFound, notify, audit, fcfa } = require('../lib');
const providers = require('../providers');
const orders = require('./orders');
const stock = require('./stock');
const serviceRequests = require('./serviceRequests');

const newReference = () => 'BMP-' + crypto.randomBytes(7).toString('hex').toUpperCase();

async function ensureInvoice(client, order) {
  const { rows } = await client.query('SELECT id FROM invoices WHERE order_id=$1', [order.id]);
  if (rows.length) return;
  const number = await orders.nextNumber(client, 'invoice_number_seq', 'FAC');
  await client.query('INSERT INTO invoices(number,order_id,user_id,total) VALUES ($1,$2,$3,$4)', [number, order.id, order.user_id, order.total]);
}

// Calcule le montant à payer et crée la transaction « pending » puis l'ouvre chez le prestataire.
async function initiate(user, orderId, providerName, method) {
  const provider = providers.get(providerName);
  if (!provider || !provider.isConfigured()) throw bad('Ce moyen de paiement n\'est pas encore activé sur la plateforme');

  const prepared = await tx(async client => {
    const { rows: [order] } = await client.query('SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE', [orderId, user.id]);
    if (!order) throw notFound('Commande introuvable');
    if (!['pending_payment', 'payment_in_progress', 'paid', 'confirmed', 'preparing', 'ready_to_ship'].includes(order.status) || order.payment_status === 'paid') {
      throw conflict('Cette commande ne peut plus être payée');
    }
    const remaining = order.total - order.amount_paid;
    let purpose = 'full', amount = remaining;
    if (order.payment_plan === 'deposit' && order.amount_paid === 0) {
      purpose = 'deposit'; amount = Math.ceil(order.total * order.deposit_pct / 100);
    } else if (order.amount_paid > 0) purpose = 'balance';
    if (amount <= 0) throw conflict('Aucun montant à payer');
    await client.query("UPDATE payments SET status='cancelled' WHERE order_id=$1 AND status='pending' AND kind='payment'", [order.id]);
    const { rows: [payment] } = await client.query(
      `INSERT INTO payments(order_id,user_id,provider,method,purpose,amount,reference) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [order.id, user.id, providerName, method || null, purpose, amount, newReference()]);
    if (order.status === 'pending_payment') {
      await client.query("UPDATE orders SET status='payment_in_progress', updated_at=now() WHERE id=$1", [order.id]);
      await orders.history(client, order.id, 'payment_in_progress', 'Paiement initié', user.id);
    }
    return { order, payment };
  });

  try {
    const r = await provider.init({ payment: prepared.payment, order: prepared.order, user });
    await query('UPDATE payments SET checkout_url=$1, provider_ref=$2 WHERE id=$3', [r.checkoutUrl, r.providerRef, prepared.payment.id]);
    return { reference: prepared.payment.reference, amount: prepared.payment.amount, purpose: prepared.payment.purpose, checkoutUrl: r.checkoutUrl };
  } catch (e) {
    await query("UPDATE payments SET status='failed', failure_reason=$1 WHERE id=$2", [String(e.message).slice(0, 300), prepared.payment.id]);
    await query("UPDATE orders SET status='pending_payment' WHERE id=$1 AND status='payment_in_progress' AND amount_paid=0", [prepared.order.id]);
    throw new Error(e.message);
  }
}

// Enregistre un paiement réussi. Appelé UNIQUEMENT après confirmation serveur (API prestataire) ou encaissement manuel admin.
async function applySuccess(client, paymentId, { method, raw } = {}) {
  const { rows: [pay] } = await client.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId]);
  if (pay.status === 'succeeded') return { alreadyApplied: true, payment: pay };
  if (pay.service_request_id) return serviceRequests.applyPayment(client, pay, { method, raw });
  const { rows: [order] } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [pay.order_id]);

  const receipt = `REC-${new Date().getFullYear()}-${String(pay.id).padStart(6, '0')}`;
  await client.query(
    `UPDATE payments SET status='succeeded', confirmed_at=now(), receipt_number=$1, method=COALESCE($2,method), raw_payload=COALESCE($3,raw_payload), failure_reason=NULL WHERE id=$4`,
    [receipt, method || null, raw ? JSON.stringify(raw) : null, pay.id]);

  const paid = order.amount_paid + pay.amount;
  const full = paid >= order.total;
  let status = order.status;
  if (['pending_payment', 'payment_in_progress'].includes(status)) status = 'paid';
  await client.query(
    `UPDATE orders SET amount_paid=$1, payment_status=$2, status=$3, updated_at=now() WHERE id=$4`,
    [paid, full ? 'paid' : 'partial', status, order.id]);
  if (status !== order.status) await orders.history(client, order.id, status, `Paiement reçu (${fcfa(pay.amount)})`, null);
  await client.query(
    `INSERT INTO ledger_entries(order_id,payment_id,account,amount,memo) VALUES ($1,$2,'revenue',$3,$4)`,
    [order.id, pay.id, pay.amount, `Encaissement ${pay.purpose} ${receipt}`]);

  if (full) {
    const { rows: ex } = await client.query("SELECT 1 FROM ledger_entries WHERE order_id=$1 AND account='commission' LIMIT 1", [order.id]);
    if (!ex.length) {
      const { rows: items } = await client.query('SELECT vendor_id, line_total, commission FROM order_items WHERE order_id=$1', [order.id]);
      for (const it of items) {
        if (it.commission > 0) await client.query("INSERT INTO ledger_entries(order_id,vendor_id,account,amount,memo) VALUES ($1,$2,'commission',$3,'Commission plateforme')", [order.id, it.vendor_id, it.commission]);
        await client.query("INSERT INTO ledger_entries(order_id,vendor_id,account,amount,memo) VALUES ($1,$2,'vendor_payable',$3,'À reverser au vendeur')", [order.id, it.vendor_id, it.line_total - it.commission]);
      }
    }
  }
  await ensureInvoice(client, { ...order, total: order.total });
  await notify(order.user_id, 'payment', `Paiement confirmé — ${order.number}`, `${fcfa(pay.amount)} reçus. Reçu ${receipt}.`, `/compte/commandes/${order.id}`, client);
  return { alreadyApplied: false, payment: { ...pay, status: 'succeeded', receipt_number: receipt } };
}

async function markFailed(client, pay, reason, status = 'failed') {
  await client.query('UPDATE payments SET status=$1, failure_reason=$2 WHERE id=$3 AND status<>\'succeeded\'', [status, reason, pay.id]);
  if (pay.service_request_id) return;
  await client.query("UPDATE orders SET status='pending_payment', updated_at=now() WHERE id=$1 AND status='payment_in_progress' AND amount_paid=0", [pay.order_id]);
  const { rows: [o] } = await client.query('SELECT user_id, number, id FROM orders WHERE id=$1', [pay.order_id]);
  await notify(o.user_id, 'payment', `Paiement échoué — ${o.number}`, reason || 'Le paiement n\'a pas abouti. Vous pouvez réessayer.', `/compte/commandes/${o.id}`, client);
}

// Vérifie auprès du prestataire (source de vérité) puis applique le résultat. Idempotent.
async function confirmWithProvider(reference) {
  const { rows: [pay] } = await query('SELECT * FROM payments WHERE reference=$1 AND kind=\'payment\'', [reference]);
  if (!pay) throw notFound('Transaction inconnue');
  if (pay.status === 'succeeded') return pay;
  const provider = providers.get(pay.provider);
  if (!provider || pay.provider === 'manual') return pay;
  const result = await provider.verify(reference, pay);
  return tx(async client => {
    if (result.status === 'succeeded') {
      if (result.amount != null && Number(result.amount) !== Number(pay.amount)) {
        await markFailed(client, pay, `Montant incohérent (attendu ${pay.amount}, reçu ${result.amount})`);
        const { rows: [p] } = await client.query('SELECT * FROM payments WHERE id=$1', [pay.id]);
        return p;
      }
      await applySuccess(client, pay.id, { method: result.method, raw: result.raw });
    } else if (result.status === 'failed' || result.status === 'cancelled') {
      await markFailed(client, pay, 'Paiement refusé ou annulé', result.status === 'cancelled' ? 'cancelled' : 'failed');
    }
    const { rows: [p] } = await client.query('SELECT * FROM payments WHERE id=$1', [pay.id]);
    return p;
  });
}

// Webhook : signature d'abord, puis confirmation serveur — le corps de la requête n'est jamais cru seul.
async function handleWebhook(providerName, req) {
  const provider = providers.get(providerName);
  if (!provider) throw notFound();
  const sigOk = !!provider.verifySignature(req);
  const reference = provider.referenceFrom(req) || null;
  const { rows: [ev] } = await query(
    'INSERT INTO payment_events(provider,reference,signature_ok,payload) VALUES ($1,$2,$3,$4) RETURNING id',
    [providerName, reference, sigOk, JSON.stringify(req.body || {})]);
  if (!sigOk) { await query("UPDATE payment_events SET outcome='signature_invalide' WHERE id=$1", [ev.id]); return { ok: false, status: 401 }; }
  if (!reference) { await query("UPDATE payment_events SET outcome='reference_absente' WHERE id=$1", [ev.id]); return { ok: false, status: 400 }; }
  try {
    const p = await confirmWithProvider(reference);
    await query('UPDATE payment_events SET outcome=$1 WHERE id=$2', [p.status, ev.id]);
  } catch (e) {
    await query('UPDATE payment_events SET outcome=$1 WHERE id=$2', ['erreur: ' + e.message.slice(0, 100), ev.id]);
    return { ok: false, status: 500 };
  }
  return { ok: true, status: 200 };
}

// Encaissement manuel par le personnel (espèces, virement, Mobile Money reçu hors ligne). Tracé dans l'audit.
async function recordManual(req, orderId, { amount, method, note }) {
  return tx(async client => {
    const { rows: [order] } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
    if (!order) throw notFound('Commande introuvable');
    if (['cancelled', 'refunded'].includes(order.status)) throw conflict('Commande annulée ou remboursée');
    const remaining = order.total - order.amount_paid;
    if (amount > remaining) throw bad(`Le montant dépasse le solde restant (${fcfa(remaining)})`);
    const purpose = order.amount_paid > 0 ? 'balance' : (amount < order.total ? 'deposit' : 'full');
    const { rows: [pay] } = await client.query(
      `INSERT INTO payments(order_id,user_id,provider,method,purpose,amount,reference,raw_payload)
       VALUES ($1,$2,'manual',$3,$4,$5,$6,$7) RETURNING id`,
      [order.id, order.user_id, method, purpose, amount, newReference(), JSON.stringify({ note, recorded_by: req.user.id })]);
    await client.query("UPDATE payments SET status='pending' WHERE id=$1", [pay.id]);
    const r = await applySuccess(client, pay.id, { method });
    await audit(req, 'payment.manual', 'order', order.id, { amount, method, note }, client);
    return r.payment;
  });
}

async function refund(req, orderId, { amount, reason, restock }) {
  return tx(async client => {
    const { rows: [order] } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
    if (!order) throw notFound('Commande introuvable');
    const refundable = order.amount_paid - order.amount_refunded;
    if (refundable <= 0) throw conflict('Aucun montant remboursable');
    const amt = amount == null ? refundable : amount;
    if (amt > refundable) throw bad(`Montant maximal remboursable : ${fcfa(refundable)}`);
    const reference = newReference();
    const { rows: [pay] } = await client.query(
      `INSERT INTO payments(order_id,user_id,provider,kind,purpose,amount,status,reference,confirmed_at,raw_payload,receipt_number)
       VALUES ($1,$2,'manual','refund','refund',$3,'succeeded',$4,now(),$5,$6) RETURNING id`,
      [order.id, order.user_id, amt, reference, JSON.stringify({ reason, by: req.user.id }), 'RMB-' + reference.slice(4)]);
    await client.query("INSERT INTO ledger_entries(order_id,payment_id,account,amount,memo) VALUES ($1,$2,'refund',$3,$4)", [order.id, pay.id, -amt, reason || 'Remboursement']);
    const refunded = order.amount_refunded + amt;
    const fullyRefunded = refunded >= order.amount_paid;
    let status = order.status;
    if (fullyRefunded && !['cancelled', 'refunded'].includes(order.status)) {
      const items = await orders.orderItems(client, order.id);
      const shipped = ['out_for_delivery', 'delivered'].includes(order.status);
      if (shipped) { if (restock) await stock.returnToStock(client, order.id, order.warehouse_id, items, req.user.id); }
      else await stock.release(client, order.id, order.warehouse_id, items, 'Remboursement', req.user.id);
      status = 'refunded';
      await client.query("UPDATE deliveries SET status='failed' WHERE order_id=$1 AND status NOT IN ('delivered')", [order.id]);
      await orders.history(client, order.id, 'refunded', reason, req.user.id);
    }
    await client.query('UPDATE orders SET amount_refunded=$1, payment_status=$2, status=$3, updated_at=now() WHERE id=$4',
      [refunded, fullyRefunded ? 'refunded' : order.payment_status, status, order.id]);
    await notify(order.user_id, 'payment', `Remboursement — ${order.number}`, `${fcfa(amt)} remboursés.`, `/compte/commandes/${order.id}`, client);
    await audit(req, 'payment.refund', 'order', order.id, { amount: amt, reason }, client);
    return { amount: amt, fully: fullyRefunded };
  });
}

// Réconciliation : compare transactions, commandes et grand livre. Toute ligne retournée est une anomalie.
async function reconcile() {
  const { rows } = await query(`
    SELECT o.id, o.number, o.total, o.amount_paid, o.amount_refunded,
           COALESCE((SELECT SUM(amount) FROM payments p WHERE p.order_id=o.id AND p.kind='payment' AND p.status='succeeded'),0) AS payments_sum,
           COALESCE((SELECT SUM(amount) FROM payments p WHERE p.order_id=o.id AND p.kind='refund' AND p.status='succeeded'),0) AS refunds_sum,
           COALESCE((SELECT SUM(amount) FROM ledger_entries l WHERE l.order_id=o.id AND l.account IN ('revenue','refund')),0) AS ledger_net
      FROM orders o`);
  const issues = [];
  for (const r of rows) {
    const probs = [];
    if (r.payments_sum !== r.amount_paid) probs.push(`Paiements (${r.payments_sum}) ≠ montant payé de la commande (${r.amount_paid})`);
    if (r.refunds_sum !== r.amount_refunded) probs.push(`Remboursements (${r.refunds_sum}) ≠ montant remboursé (${r.amount_refunded})`);
    if (r.ledger_net !== r.payments_sum - r.refunds_sum) probs.push(`Grand livre (${r.ledger_net}) ≠ flux nets (${r.payments_sum - r.refunds_sum})`);
    if (r.amount_paid > r.total) probs.push(`Trop-perçu de ${fcfa(r.amount_paid - r.total)}`);
    if (probs.length) issues.push({ order_id: r.id, number: r.number, problems: probs });
  }
  return { checked: rows.length, issues };
}

// Paiement du devis d'une demande de service : le montant est celui du devis, fixé côté serveur.
async function initiateService(user, requestId) {
  const provider = providers.get('pi');
  if (!provider || !provider.isConfigured()) throw bad('Le paiement Pi n\'est pas encore activé sur la plateforme');
  return tx(async client => {
    const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 AND user_id=$2 FOR UPDATE', [requestId, user.id]);
    if (!sr) throw notFound('Demande introuvable');
    let purpose, amount, memo;
    if (sr.status === 'awaiting_fee' && sr.request_fee > 0) { purpose = 'request_fee'; amount = sr.request_fee; memo = `Frais de demande ${sr.number}`; }
    else if (sr.status === 'quoted' && sr.quote_amount) {
      purpose = 'full'; amount = sr.quote_amount; memo = `Devis ${sr.number}`;
      if (sr.quote_valid_until) {
        const end = new Date(sr.quote_valid_until); end.setHours(23, 59, 59, 999);
        if (end < new Date()) throw conflict('Ce devis a expiré : demandez un nouveau devis');
      }
    } else throw conflict('Aucun paiement à effectuer pour cette demande');
    await client.query("UPDATE payments SET status='cancelled' WHERE service_request_id=$1 AND status='pending' AND kind='payment'", [sr.id]);
    const { rows: [payment] } = await client.query(
      `INSERT INTO payments(service_request_id,user_id,provider,method,purpose,amount,reference) VALUES ($1,$2,'pi','pi',$3,$4,$5) RETURNING *`,
      [sr.id, user.id, purpose, amount, newReference()]);
    return { reference: payment.reference, amount: payment.amount, purpose, memo };
  });
}

module.exports = { initiateService, initiate, applySuccess, confirmWithProvider, handleWebhook, recordManual, refund, reconcile, newReference };
