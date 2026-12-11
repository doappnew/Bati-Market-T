// Pi Network : SDK chargé uniquement dans Pi Browser. Aucune clé ni donnée sensible côté navigateur :
// on envoie au serveur le jeton d'accès (login) et les identifiants de paiement ; le serveur vérifie tout auprès de Pi.
import { api } from './api';

let sdkPromise;
export function loadPi() {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((ok, ko) => {
    if (window.Pi) { try { window.Pi.init({ version: '2.0' }); } catch { /* déjà initialisé */ } return ok(window.Pi); }
    const s = document.createElement('script'); s.src = 'https://sdk.minepi.com/pi-sdk.js'; s.async = true;
    s.onload = () => { try { window.Pi.init({ version: '2.0' }); ok(window.Pi); } catch (e) { ko(e); } };
    s.onerror = () => ko(new Error('Le SDK Pi est introuvable'));
    document.head.appendChild(s);
  });
  return sdkPromise;
}
export const inPiBrowser = () => /PiBrowser/i.test(navigator.userAgent);
const NEEDS_PI = new Error('Ouvrez BATI MARKET dans Pi Browser pour vous connecter avec Pi et payer en π.');

async function onIncomplete(payment) { try { await api.post('/api/pi/incomplete', { payment }); } catch { /* ignoré */ } }

export async function piLogin() {
  let Pi; try { Pi = await loadPi(); } catch { throw NEEDS_PI; }
  if (!inPiBrowser() && !Pi.authenticate) throw NEEDS_PI;
  const auth = await Pi.authenticate(['username', 'payments'], onIncomplete);
  return api.post('/api/auth/pi', { accessToken: auth.accessToken });
}

// intent = { reference, amount (mπ), memo } créé par le serveur ; le montant affiché à Pi est celui du serveur.
export async function payWithPi(intent) {
  let Pi; try { Pi = await loadPi(); } catch { throw NEEDS_PI; }
  return new Promise((ok, ko) => {
    Pi.createPayment({ amount: intent.amount / 1000, memo: intent.memo, metadata: { reference: intent.reference } }, {
      onReadyForServerApproval: id => api.post('/api/pi/approve', { paymentId: id, reference: intent.reference }).catch(ko),
      onReadyForServerCompletion: (id, txid) => api.post('/api/pi/complete', { paymentId: id, txid }).then(ok).catch(ko),
      onCancel: () => { api.post('/api/pi/cancel', { reference: intent.reference }).catch(() => {}); ko(new Error('Paiement annulé')); },
      onError: e => ko(new Error((e && e.message) || 'Erreur de paiement Pi')),
    });
  });
}
