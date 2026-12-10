// Client minimal de l'API Pi Network (https://api.minepi.com/v2). Les clés ne sont jamais journalisées.
const config = require('../config');
const { HttpError } = require('../lib');

const enabled = () => !!config.payments.pi.apiKey;

async function request(method, path, { body, bearer } = {}) {
  const cfg = config.payments.pi;
  if (!bearer && !cfg.apiKey) throw new HttpError(503, 'Le paiement Pi n\'est pas encore activé sur la plateforme', 'pi_disabled');
  let res;
  try {
    res = await fetch(cfg.apiBase + path, {
      method,
      headers: { Authorization: bearer ? `Bearer ${bearer}` : `Key ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    console.error(`payments: API Pi ${method} ${path.replace(/[0-9A-Za-z_-]{12,}/g, '{id}')} injoignable (${e.name})`);
    throw new HttpError(502, 'Le réseau Pi est momentanément injoignable. Réessayez.', 'pi_unreachable');
  }
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = {}; }
  if (!res.ok) {
    console.error(`payments: API Pi ${method} ${path.replace(/[0-9A-Za-z_-]{12,}/g, '{id}')} ${res.status} ${json.error || json.error_message || ''}`);
    throw new HttpError(res.status === 401 || res.status === 403 ? 502 : 400, `Pi a refusé l'opération (${res.status}${json.error ? ' ' + json.error : ''})`, 'pi_error');
  }
  return json;
}

module.exports = {
  enabled,
  me: accessToken => request('GET', '/me', { bearer: accessToken }),
  getPayment: id => request('GET', `/payments/${encodeURIComponent(id)}`),
  approve: id => request('POST', `/payments/${encodeURIComponent(id)}/approve`),
  complete: (id, txid) => request('POST', `/payments/${encodeURIComponent(id)}/complete`, { body: { txid } }),
  cancel: id => request('POST', `/payments/${encodeURIComponent(id)}/cancel`),
};
