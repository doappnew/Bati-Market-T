import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from './store';
import { api } from './api';

export const fcfa = n => n == null ? '—' : new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/[  ]/g, ' ') + ' FCFA';
export const dateFr = d => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const dateTimeFr = d => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const UNIT = { piece: 'pièce', sac: 'sac', kg: 'kg', tonne: 'tonne', metre: 'm', m2: 'm²', m3: 'm³', rouleau: 'rouleau', carton: 'carton', paquet: 'paquet', lot: 'lot' };
export const UNITS = Object.keys(UNIT);

export const ORDER_STATUS = {
  pending_payment: ['En attente de paiement', 'warn'], payment_in_progress: ['Paiement en cours', 'warn'], paid: ['Payée', 'ok'], confirmed: ['Confirmée', 'ok'],
  preparing: ['En préparation', 'info'], ready_to_ship: ['Prête à expédier', 'info'], out_for_delivery: ['En cours de livraison', 'info'], delivered: ['Livrée', 'ok'],
  cancelled: ['Annulée', 'muted'], refunded: ['Remboursée', 'muted'], disputed: ['En litige', 'bad'],
};
export const PAY_STATUS = { unpaid: 'Non payée', partial: 'Acompte versé', paid: 'Payée', refunded: 'Remboursée' };
export const QUOTE_STATUS = { requested: ['Demandé', 'warn'], in_review: ['En étude', 'info'], sent: ['Envoyé', 'ok'], accepted: ['Accepté', 'ok'], declined: ['Refusé', 'muted'], expired: ['Expiré', 'muted'], converted: ['Transformé en commande', 'ok'] };
export const Badge = ({ map, k }) => { const [l, c] = map[k] || [k, 'muted']; return <span className={`badge ${c}`}>{l}</span>; };

export function Stars({ value = 0, count }) {
  const full = Math.round(value);
  return <span className="stars" aria-label={`Note ${value} sur 5`}>{'★★★★★'.slice(0, full)}<i>{'★★★★★'.slice(full)}</i>{count != null && <small> ({count})</small>}</span>;
}

export function Loading({ label = 'Chargement…' }) { return <div className="loading" role="status"><span className="spinner" />{label}</div>; }
export const Empty = ({ title, children, action }) => <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
export const ErrorBox = ({ error }) => error ? <div className="alert bad" role="alert">{error.message || String(error)}</div> : null;

export function useLoad(fn, deps = []) {
  const [state, set] = useState({ loading: true, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true; set(s => ({ ...s, loading: true, error: null }));
    fn().then(data => live && set({ loading: false, data, error: null })).catch(error => live && set({ loading: false, data: null, error }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick(t => t + 1) };
}

export function Field({ label, hint, children, error }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}{error && <small className="err">{error}</small>}</label>;
}

export function ProductCard({ p }) {
  const { user, setCartCount, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const disc = p.old_price && p.old_price > p.price ? Math.round((1 - p.price / p.old_price) * 100) : 0;
  const add = async e => {
    e.preventDefault();
    if (!user) return toast('Connectez-vous pour ajouter au panier', 'bad');
    setBusy(true);
    try { await api.put('/api/cart/items', { product_id: p.id, quantity: p.min_qty }); setCartCount(c => c + 1); toast(`Ajouté : ${p.name}`); }
    catch (er) { toast(er.message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <Link to={`/produit/${p.slug}`} className="pcard">
      <div className="pimg"><img src={p.image} alt="" loading="lazy" width="300" height="220" />{disc > 0 && <span className="tag-promo">-{disc} %</span>}
        {!p.in_stock && <span className="tag-out">Rupture</span>}</div>
      <div className="pbody">
        <small className="pbrand">{p.brand_name || p.category_name}</small>
        <h3>{p.name}</h3>
        <div className="pprice"><strong>{fcfa(p.price)}</strong><span>/ {UNIT[p.unit]}</span>{disc > 0 && <s>{fcfa(p.old_price)}</s>}</div>
        {p.pro_price != null && <div className="pro-line">Prix pro : <b>{fcfa(p.pro_price)}</b></div>}
        {p.wholesale_price != null && <div className="ws-line">Dès {p.wholesale_min_qty} : {fcfa(p.wholesale_price)}</div>}
        {p.quote_only ? <span className="btn small ghost">Demander un devis</span>
          : <button className="btn small" onClick={add} disabled={busy || !p.in_stock}>{p.in_stock ? 'Ajouter au panier' : 'Indisponible'}</button>}
      </div>
    </Link>
  );
}

export const Logo = ({ light }) => (
  <span className={`logo ${light ? 'light' : ''}`} aria-label="BATI MARKET">
    <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true"><rect width="40" height="40" rx="8" fill={light ? '#fff' : '#0B2A5B'} /><path d="M9 29V11h8c4 0 6 2 6 5 0 2-1 3.500-3 4 2.500.5 4 2 4 4.500 0 3.500-2.500 4.500-6.500 4.500zm6-11h2c1.500 0 2-.7 2-1.800s-.5-1.700-2-1.700h-2zm0 8h2.500c1.500 0 2.200-.7 2.200-2s-.7-2-2.200-2H15z" fill={light ? '#0B2A5B' : '#fff'} /><rect x="27" y="11" width="6" height="18" rx="1.500" fill="#F26A1B" /></svg>
    <b>BATI<em>MARKET</em></b>
  </span>
);

export function Pagination({ page, pages, onChange }) {
  if (pages <= 1) return null;
  return <nav className="pager" aria-label="Pagination"><button className="btn ghost small" disabled={page <= 1} onClick={() => onChange(page - 1)}>Précédent</button>
    <span>Page {page} sur {pages}</span><button className="btn ghost small" disabled={page >= pages} onClick={() => onChange(page + 1)}>Suivant</button></nav>;
}
