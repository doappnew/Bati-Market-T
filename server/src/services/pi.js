// Paiement Pi (de l'utilisateur vers l'application) : le montant est décidé par le serveur ; le SDK ne fait que l'exécuter.
// Flux : intent (serveur crée la transaction) → Pi.createPayment (navigateur) → approve → complete (serveur, après vérification API Pi).
const { query, tx } = require('../db');
const { bad, conflict, notFound, forbidden } = require('../lib');
const piApi = require('./piApi');
const payments = require('./payments');

const toMilli = amount => Math.round(Number(amount) * 1000);

async function ownedPayment(user, where, value) {
  const { rows: [pay] } = await query(`SELECT * FROM payments WHERE ${where}=$1 AND provider='pi' AND kind='payment'`, [value]);
  if (!pay || pay.user_id !== user.id) throw notFound('Transaction inconnue');
  return pay;
}

// Vérifie que le paiement Pi correspond bien à la transaction du serveur (propriétaire, montant, référence).
function checkMatch(user, pay, piPay) {
  if (!user.pi_uid) throw forbidden('Connectez votre compte Pi avant de payer');
  if (piPay.user_uid !== user.pi_uid) throw forbidden('Ce paiement Pi appartient à un autre compte');
  if (toMilli(piPay.amount) !== pay.amount) throw bad('Montant Pi différent du montant attendu');
  if (!piPay.metadata || piPay.metadata.reference !== pay.reference) throw bad('Référence de paiement inconnue');
  const st = piPay.status || {};
  if (st.cancelled || st.user_cancelled) throw conflict('Ce paiement Pi a été annulé');
}

async function approve(user, { paymentId, reference }) {
  const pay = await ownedPayment(user, 'reference', reference);
  if (pay.status === 'succeeded') return { ok: true, already: true };
  if (pay.status !== 'pending') throw conflict('Cette transaction n\'est plus en attente');
  if (pay.provider_ref && pay.provider_ref !== paymentId) throw conflict('Un autre paiement Pi est déjà associé à cette transaction');
  const piPay = await piApi.getPayment(paymentId);
  checkMatch(user, pay, piPay);
  await query('UPDATE payments SET provider_ref=$1 WHERE id=$2', [paymentId, pay.id]);
  if (!(piPay.status && piPay.status.developer_approved)) await piApi.approve(paymentId);
  return { ok: true };
}

async function complete(user, { paymentId, txid }) {
  const pay = await ownedPayment(user, 'provider_ref', paymentId);
  if (pay.status === 'succeeded') return { ok: true, already: true, reference: pay.reference };
  const piPay = await piApi.getPayment(paymentId);
  checkMatch(user, pay, piPay);
  if (!(piPay.status && piPay.status.developer_approved)) throw conflict('Paiement non approuvé');
  const realTx = (piPay.transaction && piPay.transaction.txid) || txid;
  if (!realTx) throw bad('Transaction blockchain absente');
  if (!(piPay.status && piPay.status.developer_completed)) await piApi.complete(paymentId, realTx);
  await tx(client => payments.applySuccess(client, pay.id, { method: 'pi', raw: { identifier: paymentId, txid: realTx, network: piPay.network } }));
  return { ok: true, reference: pay.reference };
}

// Paiement resté « incomplet » côté Pi (fermeture de l'appli, coupure réseau…), signalé par le SDK à la connexion.
async function incomplete(user, piPay) {
  const paymentId = piPay && piPay.identifier;
  if (!paymentId) throw bad('Paiement invalide');
  const { rows: [pay] } = await query("SELECT * FROM payments WHERE provider='pi' AND provider_ref=$1", [paymentId]);
  if (!pay || pay.user_id !== user.id) return { ok: true, ignored: true };   // paiement d'une autre application ou inconnu
  if (pay.status === 'succeeded') return { ok: true, already: true };
  const txid = piPay.transaction && piPay.transaction.txid;
  if (txid) return complete(user, { paymentId, txid });
  try { await piApi.cancel(paymentId); } catch { /* déjà annulé */ }
  await query("UPDATE payments SET status='cancelled', failure_reason='Paiement Pi interrompu' WHERE id=$1 AND status='pending'", [pay.id]);
  if (pay.order_id) await query("UPDATE orders SET status='pending_payment', updated_at=now() WHERE id=$1 AND status='payment_in_progress' AND amount_paid=0", [pay.order_id]);
  return { ok: true, cancelled: true };
}

// L'utilisateur a fermé la fenêtre de paiement : on libère la transaction.
async function cancelByUser(user, reference) {
  const pay = await ownedPayment(user, 'reference', reference);
  if (pay.status !== 'pending') return { ok: true };
  if (pay.provider_ref) { try { await piApi.cancel(pay.provider_ref); } catch { /* ignoré */ } }
  await query("UPDATE payments SET status='cancelled', failure_reason='Annulé par le client' WHERE id=$1 AND status='pending'", [pay.id]);
  if (pay.order_id) await query("UPDATE orders SET status='pending_payment', updated_at=now() WHERE id=$1 AND status='payment_in_progress' AND amount_paid=0", [pay.order_id]);
  return { ok: true };
}

module.exports = { approve, complete, incomplete, cancelByUser };
