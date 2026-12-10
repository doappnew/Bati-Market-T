require('dotenv').config({ quiet: true });

const env = process.env.NODE_ENV || 'development';
const isProd = env === 'production';

function required(name, fallbackDev) {
  const v = process.env[name];
  if (v) return v;
  if (!isProd && fallbackDev !== undefined) return fallbackDev;
  throw new Error(`Variable d'environnement manquante : ${name}`);
}

module.exports = {
  env,
  isProd,
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL', 'postgres://postgres@localhost:5433/batimarket'),
  dbSsl: process.env.DB_SSL === 'true' || (isProd && process.env.DB_SSL !== 'false'),
  jwtSecret: required('JWT_SECRET', 'dev-only-secret-change-me'),
  jwtExpires: process.env.JWT_EXPIRES || '7d',
  publicUrl: process.env.PUBLIC_URL || 'http://localhost:5173',
  apiUrl: process.env.API_URL || 'http://localhost:4000',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map(s => s.trim()),
  company: {
    name: 'BATI MARKET',
    address: process.env.COMPANY_ADDRESS || 'Abidjan, Côte d\'Ivoire',
    phone: process.env.COMPANY_PHONE || '+225 00 00 00 00 00',
    email: process.env.COMPANY_EMAIL || 'contact@batimarket.ci',
    ifu: process.env.COMPANY_IFU || '',
  },
  payments: {
    pi: { apiKey: process.env.PI_API_KEY || '', apiBase: process.env.PI_API_BASE || 'https://api.minepi.com/v2', validationKey: process.env.PI_VALIDATION_KEY || '' },
    // Aucune confirmation n'est jamais simulée : sans clés réelles, seul le paiement manuel (encaissé par un admin) existe.
    cinetpay: {
      apiKey: process.env.CINETPAY_API_KEY || '',
      siteId: process.env.CINETPAY_SITE_ID || '',
      secretKey: process.env.CINETPAY_SECRET_KEY || '',
      baseUrl: process.env.CINETPAY_BASE_URL || 'https://api-checkout.cinetpay.com/v2',
    },
    paydunya: {
      masterKey: process.env.PAYDUNYA_MASTER_KEY || '',
      privateKey: process.env.PAYDUNYA_PRIVATE_KEY || '',
      token: process.env.PAYDUNYA_TOKEN || '',
      mode: process.env.PAYDUNYA_MODE || 'test',
    },
  },
  loyalty: { pointsPerFcfa: 1000, pointValueFcfa: 100 }, // 1 point par π dépensé (1000 mπ), 1 point = 0,1 π
  maxUploadBytes: 5 * 1024 * 1024,
};
