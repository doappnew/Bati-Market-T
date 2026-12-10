// Intégration PayDunya (checkout invoice). Non testable sans compte marchand :
// configurer PAYDUNYA_MASTER_KEY, PAYDUNYA_PRIVATE_KEY, PAYDUNYA_TOKEN (PAYDUNYA_MODE=live en production).
const crypto = require('crypto');
const config = require('../config');
const cfg = () => config.payments.paydunya;
const base = () => cfg().mode === 'live' ? 'https://app.paydunya.com/api/v1' : 'https://app.paydunya.com/sandbox-api/v1';
const headers = () => ({
  'Content-Type': 'application/json', 'PAYDUNYA-MASTER-KEY': cfg().masterKey,
  'PAYDUNYA-PRIVATE-KEY': cfg().privateKey, 'PAYDUNYA-TOKEN': cfg().token,
});

module.exports = {
  label: 'PayDunya (Mobile Money & cartes)',
  methods: ['mtn_momo', 'moov_money', 'celtiis_cash', 'card'],
  isConfigured: () => !!(cfg().masterKey && cfg().privateKey && cfg().token),

  async init({ payment, order }) {
    const res = await fetch(`${base()}/checkout-invoice/create`, {
      method: 'POST', headers: headers(),
      body: JSON.stringify({
        invoice: { total_amount: payment.amount, description: `Commande ${order.number}` },
        store: { name: 'BATI MARKET' },
        custom_data: { reference: payment.reference },
        actions: {
          callback_url: `${config.apiUrl}/api/payments/webhook/paydunya`,
          return_url: `${config.publicUrl}/compte/commandes/${order.id}?paiement=retour`,
          cancel_url: `${config.publicUrl}/compte/commandes/${order.id}?paiement=annule`,
        },
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (j.response_code !== '00') throw new Error(`PayDunya : ${j.response_text || 'initialisation refusée'}`);
    return { checkoutUrl: j.response_text, providerRef: j.token };
  },

  // L'IPN PayDunya contient data.hash = SHA-512 de la clé maître.
  verifySignature(req) {
    const h = req.body && req.body.data && req.body.data.hash;
    if (!h) return false;
    const expected = crypto.createHash('sha512').update(cfg().masterKey).digest('hex');
    const a = Buffer.from(expected), t = Buffer.from(String(h));
    return a.length === t.length && crypto.timingSafeEqual(a, t);
  },
  referenceFrom: req => req.body && req.body.data && req.body.data.custom_data && req.body.data.custom_data.reference,
  tokenFrom: req => req.body && req.body.data && req.body.data.invoice && req.body.data.invoice.token,

  async verify(reference, payment) {
    const token = payment && payment.provider_ref;
    if (!token) return { status: 'pending', raw: {} };
    const res = await fetch(`${base()}/checkout-invoice/confirm/${encodeURIComponent(token)}`, { headers: headers() });
    const j = await res.json().catch(() => ({}));
    const map = { completed: 'succeeded', cancelled: 'cancelled', pending: 'pending' };
    const amt = j.invoice && j.invoice.total_amount;
    return { status: map[j.status] || 'pending', amount: amt != null ? Number(amt) : null, currency: 'XOF', method: null, raw: j };
  },
};
