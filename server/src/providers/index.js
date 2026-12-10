// Fournisseurs de paiement modulaires. Un fournisseur sans clés API n'est PAS disponible :
// il n'existe aucun mode « simulation » en production. Le fournisseur « mock » n'est chargé que si NODE_ENV=test.
const config = require('../config');
const cinetpay = require('./cinetpay');
const paydunya = require('./paydunya');
const pi = require('./pi');

const registry = { pi, cinetpay, paydunya };
if (config.env === 'test') registry.mock = require('./mock');

const available = () => Object.entries(registry).filter(([, p]) => p.isConfigured()).map(([name, p]) => ({ name, label: p.label, methods: p.methods }));
const get = name => registry[name];

module.exports = { registry, available, get };
