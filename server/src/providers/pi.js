// Pi Network : le paiement est lancé par le SDK dans Pi Browser, approuvé et complété côté serveur (voir services/pi.js).
const config = require('../config');
const piApi = require('../services/piApi');

module.exports = {
  label: 'Pi Network', methods: ['pi'],
  isConfigured: () => !!config.payments.pi.apiKey,
  async init() { return { checkoutUrl: null, providerRef: null }; },
  verifySignature: () => false,       // pas de webhook : confirmation par appel direct à l'API Pi
  referenceFrom: () => null,
  async verify(_reference, pay) {
    if (!pay.provider_ref) return { status: 'pending', raw: {} };
    const p = await piApi.getPayment(pay.provider_ref);
    const st = p.status || {};
    if (st.cancelled || st.user_cancelled) return { status: 'cancelled', raw: p };
    if (st.developer_completed && p.transaction && p.transaction.verified !== false) return { status: 'succeeded', amount: Math.round(Number(p.amount) * 1000), method: 'pi', raw: p };
    return { status: 'pending', raw: p };
  },
};
