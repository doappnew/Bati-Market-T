const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const config = require('../src/config');

// Faux serveur Pi : uniquement en test, jamais en production.
const piDb = new Map();
const realFetch = global.fetch;
function stubPi() {
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.minepi.com')) return realFetch(url, opts);
    const path = u.replace('https://api.minepi.com/v2', ''); const m = opts.method || 'GET';
    const json = (code, body) => ({ ok: code < 300, status: code, text: async () => JSON.stringify(body) });
    if (path === '/me') {
      const t = (opts.headers.Authorization || '').replace('Bearer ', '');
      return t.startsWith('tok-') ? json(200, { uid: 'uid-' + t.slice(4,9), username: 'pioneer_' + t.slice(4,9) }) : json(401, { error: 'unauthorized' });
    }
    if ((opts.headers.Authorization || '') !== 'Key test-api-key') return json(401, { error: 'unauthorized' });
    let mm;
    if ((mm = path.match(/^\/payments\/([^/]+)\/approve$/))) { piDb.get(mm[1]).status.developer_approved = true; return json(200, piDb.get(mm[1])); }
    if ((mm = path.match(/^\/payments\/([^/]+)\/complete$/))) { const p = piDb.get(mm[1]); p.status.developer_completed = true; p.transaction = { txid: JSON.parse(opts.body).txid, verified: true }; return json(200, p); }
    if ((mm = path.match(/^\/payments\/([^/]+)$/))) return piDb.has(mm[1]) ? json(200, piDb.get(mm[1])) : json(404, { error: 'payment_not_found' });
    return json(404, {});
  };
}
const mkPiPayment = (id, uid, amountPi, reference) => piDb.set(id, { identifier: id, user_uid: uid, amount: amountPi, metadata: { reference }, status: { developer_approved: false, developer_completed: false, cancelled: false, user_cancelled: false }, transaction: null, network: 'Pi Testnet' });

let adm, cust, svc;
before(async () => {
  config.payments.pi.apiKey = 'test-api-key'; stubPi();
  await H.resetDb();
  await H.makeUser('admin@t.test', 'admin');
  const { rows: [s] } = await H.query("INSERT INTO services(slug,name,description) VALUES ('peinture','Peinture','x') RETURNING *"); svc = s;
  adm = await H.login('admin@t.test');
  cust = H.client();
});
after(async () => { global.fetch = realFetch; await H.pool.end(); });

describe('Pi : connexion et devis de service', () => {
  test('connexion Pi crée un compte, jeton invalide refusé', async () => {
    assert.equal((await cust.post('/api/auth/pi', { accessToken: 'bad-token-xx' })).status, 401);
    const r = await cust.post('/api/auth/pi', { accessToken: 'tok-alice-xxxxxx' });
    assert.equal(r.status, 200); assert.equal(r.body.user.pi_username, 'pioneer_alice');
    assert.equal((await cust.get('/api/auth/me')).body.user.pi_linked, true);
  });
  let reqId, ref;
  test('demande → devis → paiement Pi → planification', async () => {
    let r = await cust.post('/api/service-requests', { service_id: svc.id, title: 'Peindre salon', description: 'Peinture de 2 pièces', city: 'Abidjan', address: 'Cocody Angré', phone: '+22507000000' });
    assert.equal(r.status, 201); reqId = r.body.request.id;
    assert.equal((await cust.post(`/api/pi/service-requests/${reqId}/intent`)).status, 409);   // pas de devis
    r = await adm.post(`/api/admin/service-requests/${reqId}/quote`, { amount: 500, details: 'Main d\'œuvre + peinture' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await cust.post(`/api/pi/service-requests/${reqId}/intent`);
    assert.equal(r.status, 201); assert.equal(r.body.amount, 500); ref = r.body.reference;
    // approbation : mauvais montant refusé
    mkPiPayment('PAY_BAD_AMOUNT_1', 'uid-alice', 9, ref);
    assert.equal((await cust.post('/api/pi/approve', { paymentId: 'PAY_BAD_AMOUNT_1', reference: ref })).status, 400);
    // paiement d'un autre utilisateur refusé
    mkPiPayment('PAY_OTHER_USER_1', 'uid-bob', 0.5, ref);
    assert.equal((await cust.post('/api/pi/approve', { paymentId: 'PAY_OTHER_USER_1', reference: ref })).status, 403);
    mkPiPayment('PAY_GOOD_000001', 'uid-alice', 0.5, ref);
    assert.equal((await cust.post('/api/pi/approve', { paymentId: 'PAY_GOOD_000001', reference: ref })).status, 200);
    assert.equal((await cust.post('/api/pi/complete', { paymentId: 'PAY_GOOD_000001', txid: 'abcdef123456' })).status, 200);
    // idempotent
    r = await cust.post('/api/pi/complete', { paymentId: 'PAY_GOOD_000001', txid: 'abcdef123456' });
    assert.equal(r.status, 200); assert.equal(r.body.already, true);
    r = await cust.get(`/api/service-requests/${reqId}`);
    assert.equal(r.body.request.status, 'paid'); assert.equal(r.body.request.amount_paid, 500);
    const { rows } = await H.query('SELECT count(*)::int n FROM ledger_entries WHERE payment_id=(SELECT id FROM payments WHERE reference=$1)', [ref]);
    assert.equal(rows[0].n, 1);
    r = await adm.post(`/api/admin/service-requests/${reqId}/schedule`, { scheduled_for: new Date(Date.now() + 864e5 * 3).toISOString(), note: 'Equipe de 2' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await cust.get(`/api/service-requests/${reqId}`)).body.request.status, 'scheduled');
  });
  test('un autre client ne voit pas la demande', async () => {
    const o = H.client(); await o.post('/api/auth/pi', { accessToken: 'tok-carol-xxxxxx' });
    assert.equal((await o.get(`/api/service-requests/${reqId}`)).status, 404);
  });
  test('validation-key.txt', async () => {
    config.payments.pi.validationKey = 'abc123';
    assert.equal((await cust.get('/validation-key.txt')).text, 'abc123');
  });
});
