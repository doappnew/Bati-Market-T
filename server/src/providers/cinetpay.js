// Intégration CinetPay (checkout v2). Non testable sans compte marchand : configurer
// CINETPAY_API_KEY, CINETPAY_SITE_ID et CINETPAY_SECRET_KEY.
const crypto = require('crypto');
const config = require('../config');
const cfg = () => config.payments.cinetpay;

module.exports = {
  label: 'CinetPay (Mobile Money & cartes)',
  methods: ['mtn_momo', 'moov_money', 'celtiis_cash', 'card'],
  isConfigured: () => !!(cfg().apiKey && cfg().siteId && cfg().secretKey),

  async init({ payment, order, user }) {
    const c = cfg();
    const res = await fetch(`${c.baseUrl}/payment`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apikey: c.apiKey, site_id: c.siteId, transaction_id: payment.reference,
        amount: payment.amount, currency: 'XOF', channels: 'ALL',
        description: `Commande ${order.number}`.slice(0, 120),
        notify_url: `${config.apiUrl}/api/payments/webhook/cinetpay`,
        return_url: `${config.publicUrl}/compte/commandes/${order.id}?paiement=retour`,
        customer_id: String(user.id), customer_name: user.full_name.split(' ')[0] || 'Client',
        customer_surname: user.full_name.split(' ').slice(1).join(' ') || 'BatiMarket',
        customer_email: user.email, customer_phone_number: user.phone || '', customer_country: 'BJ',
        customer_city: order.ship_snapshot.city || 'Cotonou', customer_address: order.ship_snapshot.street || 'N/A',
        customer_state: 'BJ', customer_zip_code: '00229', lang: 'fr',
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!j.data || !j.data.payment_url) throw new Error(`CinetPay : ${j.message || j.description || 'initialisation refusée'}`);
    return { checkoutUrl: j.data.payment_url, providerRef: j.data.payment_token || null };
  },

  // Vérifie l'en-tête x-token (HMAC-SHA256 des champs de notification) — première barrière.
  verifySignature(req) {
    const b = req.body || {}; const token = req.headers['x-token'];
    if (!token) return false;
    const data = ['cpm_site_id', 'cpm_trans_id', 'cpm_trans_date', 'cpm_amount', 'cpm_currency', 'signature', 'payment_method',
      'cel_phone_num', 'cpm_phone_prefixe', 'cpm_language', 'cpm_version', 'cpm_payment_config', 'cpm_page_action',
      'cpm_custom', 'cpm_designation', 'cpm_error_message'].map(k => b[k] || '').join('');
    const expected = crypto.createHmac('sha256', cfg().secretKey).update(data).digest('hex');
    const a = Buffer.from(expected), t = Buffer.from(String(token));
    return a.length === t.length && crypto.timingSafeEqual(a, t);
  },
  referenceFrom: req => (req.body || {}).cpm_trans_id,

  // Seconde barrière, la seule qui fait foi : on interroge l'API du prestataire (confirmation serveur).
  async verify(reference) {
    const c = cfg();
    const res = await fetch(`${c.baseUrl}/payment/check`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apikey: c.apiKey, site_id: c.siteId, transaction_id: reference }),
    });
    const j = await res.json().catch(() => ({}));
    const d = j.data || {};
    const map = { ACCEPTED: 'succeeded', REFUSED: 'failed', WAITING_FOR_CUSTOMER: 'pending', PENDING: 'pending' };
    return { status: map[d.status] || 'pending', amount: d.amount != null ? Number(d.amount) : null, currency: d.currency, method: d.payment_method || null, raw: j };
  },
};
