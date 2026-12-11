// Demandes de services de construction : demande → devis (admin) → paiement en Pi → planification → réalisation.
const crypto = require('crypto');
const { query, tx } = require('../db');
const { bad, conflict, notFound, forbidden, notify, audit, fcfa } = require('../lib');

const STATUS_LABELS = { awaiting_fee: 'Frais de demande à payer', requested: 'Demande envoyée', quoted: 'Devis reçu', paid: 'Payé', scheduled: 'Planifié', in_progress: 'En cours', completed: 'Terminé', cancelled: 'Annulé', declined: 'Refusé' };

async function event(client, id, status, note, actorId) {
  await client.query('INSERT INTO service_request_events(request_id,status,note,actor_id) VALUES ($1,$2,$3,$4)', [id, status, note || null, actorId || null]);
}
async function notifyAdmins(client, title, body, link) {
  const { rows } = await client.query("SELECT id FROM users WHERE role IN ('admin','manager') AND is_active");
  for (const u of rows) await notify(u.id, 'service', title, body, link, client);
}

async function getFee() {
  const { rows: [r] } = await query("SELECT value FROM settings WHERE key='service_request_fee'");
  const n = r ? Number(r.value) : 100;
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 100;
}

async function create(user, b) {
  const fee = await getFee();
  return tx(async client => {
    const { rows: [svc] } = await client.query('SELECT id,name FROM services WHERE id=$1 AND is_active', [b.service_id]);
    if (!svc) throw bad('Service indisponible');
    const { rows: [{ n }] } = await client.query("SELECT nextval('service_request_seq') AS n");
    const number = `SRV-${new Date().getFullYear()}-${String(n).padStart(6, '0')}`;
    const { rows: [sr] } = await client.query(
      `INSERT INTO service_requests(number,user_id,service_id,title,description,city,address,phone,desired_date,budget,status,request_fee,fee_paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [number, user.id, svc.id, b.title, b.description, b.city, b.address, b.phone, b.desired_date || null, b.budget || null,
        fee > 0 ? 'awaiting_fee' : 'requested', fee, fee > 0 ? null : new Date()]);
    if (fee > 0) {
      await event(client, sr.id, 'awaiting_fee', `Demande créée : frais de demande de ${fcfa(fee)} à régler pour la transmettre`, user.id);
    } else {
      await event(client, sr.id, 'requested', 'Demande de devis envoyée', user.id);
      await notifyAdmins(client, `Nouvelle demande de devis ${number}`, `${svc.name} — ${b.city}`, `/admin/demandes/${sr.id}`);
    }
    return sr;
  });
}

const SELECT = `SELECT sr.*, s.name AS service_name, s.image_url AS service_image, u.full_name AS customer_name, u.email AS customer_email
                  FROM service_requests sr JOIN services s ON s.id=sr.service_id JOIN users u ON u.id=sr.user_id`;

async function listMine(userId) {
  return (await query(`${SELECT} WHERE sr.user_id=$1 ORDER BY sr.created_at DESC`, [userId])).rows;
}
async function get(id, userId) {
  const { rows: [sr] } = await query(`${SELECT} WHERE sr.id=$1 ${userId ? 'AND sr.user_id=$2' : ''}`, userId ? [id, userId] : [id]);
  if (!sr) throw notFound('Demande introuvable');
  const { rows: events } = await query('SELECT status,note,created_at FROM service_request_events WHERE request_id=$1 ORDER BY id', [id]);
  const { rows: payments } = await query("SELECT reference,amount,status,receipt_number,confirmed_at,created_at FROM payments WHERE service_request_id=$1 ORDER BY id", [id]);
  return { ...sr, events, payments };
}
async function listAll({ status, q }) {
  const w = [], p = [];
  if (!status) w.push("sr.status<>'awaiting_fee'");
  if (status) { p.push(status); w.push(`sr.status=$${p.length}`); }
  if (q) { p.push(`%${q}%`); w.push(`(sr.number ILIKE $${p.length} OR sr.title ILIKE $${p.length} OR u.full_name ILIKE $${p.length})`); }
  return (await query(`${SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY sr.created_at DESC LIMIT 200`, p)).rows;
}

async function cancel(user, id) {
  return tx(async client => {
    const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, user.id]);
    if (!sr) throw notFound('Demande introuvable');
    if (!['awaiting_fee', 'requested', 'quoted'].includes(sr.status)) throw conflict('Cette demande ne peut plus être annulée');
    await client.query("UPDATE service_requests SET status='cancelled', updated_at=now() WHERE id=$1", [id]);
    await client.query("UPDATE payments SET status='cancelled' WHERE service_request_id=$1 AND status='pending'", [id]);
    await event(client, id, 'cancelled', 'Annulée par le client', user.id);
    if (sr.status !== 'awaiting_fee') await notifyAdmins(client, `Demande ${sr.number} annulée`, 'Le client a annulé sa demande.', `/admin/demandes/${id}`);
  });
}

// Le client refuse l'offre après réception du devis (les frais de demande restent acquis).
async function declineQuote(user, id) {
  return tx(async client => {
    const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, user.id]);
    if (!sr) throw notFound('Demande introuvable');
    if (sr.status !== 'quoted') throw conflict('Aucun devis à refuser pour cette demande');
    await client.query("UPDATE service_requests SET status='declined', declined_at=now(), updated_at=now() WHERE id=$1", [id]);
    await client.query("UPDATE payments SET status='cancelled' WHERE service_request_id=$1 AND status='pending'", [id]);
    await event(client, id, 'declined', 'Devis refusé par le client', user.id);
    await notifyAdmins(client, `Devis refusé — ${sr.number}`, 'Le client a refusé le devis.', `/admin/demandes/${id}`);
  });
}

async function quote(req, id, { amount, details, valid_until }) {
  return tx(async client => {
    const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 FOR UPDATE', [id]);
    if (!sr) throw notFound('Demande introuvable');
    if (!['requested', 'quoted'].includes(sr.status)) throw conflict('Le devis ne peut plus être modifié à ce stade');
    await client.query(
      `UPDATE service_requests SET status='quoted', quote_amount=$1, quote_details=$2, quote_valid_until=$3, quoted_at=now(), updated_at=now() WHERE id=$4`,
      [amount, details, valid_until || null, id]);
    await client.query("UPDATE payments SET status='cancelled' WHERE service_request_id=$1 AND status='pending'", [id]);
    await event(client, id, 'quoted', `Devis établi : ${fcfa(amount)}`, req.user.id);
    await notify(sr.user_id, 'service', `Votre devis ${sr.number} est prêt`, `Montant : ${fcfa(amount)}. Consultez-le et payez en Pi pour confirmer.`, `/services/demandes/${id}`, client);
    await audit(req, 'service.quote', 'service_request', id, { amount }, client);
  });
}

async function schedule(req, id, { scheduled_for, note }) {
  return tx(async client => {
    const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 FOR UPDATE', [id]);
    if (!sr) throw notFound('Demande introuvable');
    if (!['paid', 'scheduled'].includes(sr.status)) throw conflict('Le service ne peut être planifié qu\'après le paiement du devis');
    await client.query("UPDATE service_requests SET status='scheduled', scheduled_for=$1, schedule_note=$2, updated_at=now() WHERE id=$3", [scheduled_for, note || null, id]);
    const when = new Date(scheduled_for).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Africa/Abidjan' });
    await event(client, id, 'scheduled', `Intervention planifiée : ${when}${note ? ' — ' + note : ''}`, req.user.id);
    await notify(sr.user_id, 'service', `Intervention planifiée — ${sr.number}`, when, `/services/demandes/${id}`, client);
    await audit(req, 'service.schedule', 'service_request', id, { scheduled_for }, client);
  });
}

const NEXT = { scheduled: ['in_progress', 'cancelled'], paid: ['in_progress'], in_progress: ['completed'], requested: ['declined'], quoted: ['declined'] };
async function setStatus(req, id, status, note) {
  return tx(async client => {
    const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 FOR UPDATE', [id]);
    if (!sr) throw notFound('Demande introuvable');
    if (!(NEXT[sr.status] || []).includes(status)) throw conflict(`Passage impossible : ${STATUS_LABELS[sr.status]} → ${STATUS_LABELS[status]}`);
    if (status === 'cancelled' && sr.amount_paid > 0) throw conflict('Un service déjà payé ne s\'annule pas ici : traitez le remboursement avec le client');
    await client.query('UPDATE service_requests SET status=$1, admin_note=COALESCE($2,admin_note), updated_at=now() WHERE id=$3', [status, note || null, id]);
    await event(client, id, status, note || STATUS_LABELS[status], req.user.id);
    await notify(sr.user_id, 'service', `${STATUS_LABELS[status]} — ${sr.number}`, note || null, `/services/demandes/${id}`, client);
    await audit(req, 'service.status', 'service_request', id, { status }, client);
  });
}

// Appelé par services/payments.applySuccess après confirmation serveur d'un paiement Pi.
async function applyPayment(client, pay, { method, raw } = {}) {
  const { rows: [sr] } = await client.query('SELECT * FROM service_requests WHERE id=$1 FOR UPDATE', [pay.service_request_id]);
  const receipt = `REC-${pay.purpose === 'request_fee' ? 'FRAIS' : 'SRV'}-${new Date().getFullYear()}-${String(pay.id).padStart(6, '0')}`;
  if (pay.purpose === 'request_fee') {
    await client.query(
      `UPDATE payments SET status='succeeded', confirmed_at=now(), receipt_number=$1, method=COALESCE($2,method), raw_payload=COALESCE($3,raw_payload), failure_reason=NULL WHERE id=$4`,
      [receipt, method || null, raw ? JSON.stringify(raw) : null, pay.id]);
    await client.query("INSERT INTO ledger_entries(payment_id,account,amount,memo) VALUES ($1,'revenue',$2,$3)", [pay.id, pay.amount, `Frais de demande ${sr.number} — ${receipt}`]);
    if (sr.status === 'awaiting_fee') {
      await client.query("UPDATE service_requests SET status='requested', fee_paid_at=now(), updated_at=now() WHERE id=$1", [sr.id]);
      await event(client, sr.id, 'requested', `Frais de demande payés (${fcfa(pay.amount)}) : demande transmise`, null);
      await notify(sr.user_id, 'service', `Demande ${sr.number} transmise`, 'Frais reçus. Vous serez notifié dès que le devis est prêt.', `/services/demandes/${sr.id}`, client);
      await notifyAdmins(client, `Nouvelle demande de devis ${sr.number}`, `${sr.city} — frais de demande payés`, `/admin/demandes/${sr.id}`);
    }
    return { alreadyApplied: false, payment: { ...pay, status: 'succeeded', receipt_number: receipt } };
  }
  await client.query(
    `UPDATE payments SET status='succeeded', confirmed_at=now(), receipt_number=$1, method=COALESCE($2,method), raw_payload=COALESCE($3,raw_payload), failure_reason=NULL WHERE id=$4`,
    [receipt, method || null, raw ? JSON.stringify(raw) : null, pay.id]);
  const paid = sr.amount_paid + pay.amount;
  const status = sr.status === 'quoted' ? 'paid' : sr.status;
  await client.query('UPDATE service_requests SET amount_paid=$1, status=$2, paid_at=COALESCE(paid_at, now()), updated_at=now() WHERE id=$3', [paid, status, sr.id]);
  await client.query("INSERT INTO ledger_entries(payment_id,account,amount,memo) VALUES ($1,'revenue',$2,$3)", [pay.id, pay.amount, `Service ${sr.number} — ${receipt}`]);
  if (status !== sr.status) await event(client, sr.id, 'paid', `Paiement reçu : ${fcfa(pay.amount)}`, null);
  await notify(sr.user_id, 'payment', `Paiement confirmé — ${sr.number}`, `${fcfa(pay.amount)} reçus. L'équipe va planifier l'intervention.`, `/services/demandes/${sr.id}`, client);
  await notifyAdmins(client, `Devis payé — ${sr.number}`, `${fcfa(pay.amount)} reçus. À planifier.`, `/admin/demandes/${sr.id}`);
  return { alreadyApplied: false, payment: { ...pay, status: 'succeeded', receipt_number: receipt } };
}

module.exports = { getFee, declineQuote, STATUS_LABELS, create, listMine, get, listAll, cancel, quote, schedule, setStatus, applyPayment };
