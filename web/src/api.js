// Client HTTP : cookie de session httpOnly (jamais de jeton en localStorage) + en-tête anti-CSRF.
export class ApiError extends Error { constructor(msg, status, body) { super(msg); this.status = status; this.body = body; } }

async function request(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Requested-With': 'BatiMarket' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) throw new ApiError((data && data.error) || `Erreur ${res.status}`, res.status, data);
  return data;
}
export const api = {
  get: u => request('GET', u), post: (u, b = {}) => request('POST', u, b), put: (u, b = {}) => request('PUT', u, b),
  patch: (u, b = {}) => request('PATCH', u, b), del: u => request('DELETE', u),
};
export const qs = o => { const p = new URLSearchParams(); Object.entries(o).forEach(([k, v]) => { if (v !== '' && v != null && v !== false) p.set(k, v); }); const s = p.toString(); return s ? '?' + s : ''; };
export const fileToBase64 = f => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(f); });
