// UNIQUEMENT pour les tests automatisés (NODE_ENV=test). Jamais chargé en développement ni en production.
const state = { results: {} };
module.exports = {
  label: 'Fournisseur de test', methods: ['card'],
  state,
  isConfigured: () => true,
  async init({ payment }) { return { checkoutUrl: `https://pay.test/${payment.reference}`, providerRef: `tok_${payment.reference}` }; },
  verifySignature: req => req.headers['x-test-signature'] === 'valid',
  referenceFrom: req => req.body && req.body.reference,
  async verify(reference) { return state.results[reference] || { status: 'pending', raw: {} }; },
};
