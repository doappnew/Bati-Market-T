import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, qs } from '../api';
import { useApp } from '../store';
import { useLoad, Loading, ErrorBox, Empty, fcfa, UNIT, Field } from '../ui';
import { AddressForm } from './Account';

export default function Cart() {
  const { user, setCartCount, toast } = useApp(); const nav = useNavigate();
  const [addrId, setAddrId] = useState(''); const [promo, setPromo] = useState(''); const [applied, setApplied] = useState('');
  const [plan, setPlan] = useState('full'); const [pct, setPct] = useState(30); const [notes, setNotes] = useState(''); const [date, setDate] = useState('');
  const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const cart = useLoad(() => user ? api.get('/api/cart' + qs({ address_id: addrId, promo: applied })) : Promise.resolve(null), [user && user.id, addrId, applied]);
  const addrs = useLoad(() => user ? api.get('/api/auth/addresses') : Promise.resolve(null), [user && user.id]);
  useEffect(() => { if (addrs.data && !addrId && addrs.data.addresses.length) setAddrId(String((addrs.data.addresses.find(a => a.is_default) || addrs.data.addresses[0]).id)); }, [addrs.data, addrId]);

  if (user === undefined) return <Loading />;
  if (!user) return <div className="wrap section"><Empty title="Connectez-vous pour voir votre panier" action={<Link className="btn" to="/connexion" state={{ from: '/panier' }}>Se connecter</Link>}>Votre panier est enregistré sur votre compte et reste disponible sur tous vos appareils.</Empty></div>;
  if (cart.loading && !cart.data) return <Loading />;
  const c = cart.data;
  if (!c || !c.items.length) return <div className="wrap section"><Empty title="Votre panier est vide" action={<Link className="btn" to="/produits">Parcourir le catalogue</Link>}>Ajoutez des matériaux depuis le catalogue pour préparer votre commande.</Empty></div>;

  const setQty = async (it, quantity) => { try { const r = await api.put('/api/cart/items', { product_id: it.product_id, quantity }); setCartCount(r.items.reduce((s, i) => s + i.quantity, 0)); cart.reload(); } catch (e) { toast(e.message, 'bad'); } };
  const issues = c.items.some(i => i.stock_issue);
  const isPro = user.role === 'pro';
  const place = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/api/orders', { address_id: Number(addrId), promo_code: applied || undefined, plan, deposit_pct: plan === 'deposit' ? Number(pct) : undefined, notes: notes || undefined, scheduled_for: date || undefined });
      setCartCount(0); nav(`/compte/commandes/${r.order.id}?payer=1`);
    } catch (e) { setErr(e); cart.reload(); } finally { setBusy(false); }
  };
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  return (
    <div className="wrap section">
      <h1 style={{ fontSize: '2.6rem' }}>Mon panier</h1>
      <div className="two">
        <div>
          <div className="card">{c.items.map(it => (
            <div className="cartline" key={it.product_id}>
              <img src={it.image} alt="" width="96" height="72" />
              <div><Link to={`/produit/${it.slug}`}><strong>{it.name}</strong></Link><div className="muted">{fcfa(it.unit_price)} / {UNIT[it.unit]} · {it.price_kind === 'wholesale' ? 'prix de gros' : it.price_kind === 'pro' ? 'prix pro' : it.price_kind === 'tier' ? 'prix dégressif' : 'prix public'}</div>
                {it.stock_issue && <div className="badge bad">Stock disponible : {it.stock}</div>}
                <button className="link" onClick={() => setQty(it, 0)}>Retirer</button></div>
              <div className="right"><div className="qty"><button aria-label="Moins" onClick={() => setQty(it, Math.max(it.min_qty, it.quantity - 1))}>−</button>
                <input aria-label={`Quantité ${it.name}`} inputMode="numeric" defaultValue={it.quantity} key={it.quantity} onBlur={e => { const v = Number(e.target.value); if (v && v !== it.quantity) setQty(it, v); }} /><button aria-label="Plus" onClick={() => setQty(it, it.quantity + 1)}>+</button></div>
                <div><strong>{fcfa(it.line_total)}</strong></div></div>
            </div>))}</div>

          <div className="card"><h3>Livraison</h3>
            {addrs.data && addrs.data.addresses.length > 0 && !adding && <>
              <Field label="Adresse de livraison"><select value={addrId} onChange={e => setAddrId(e.target.value)}>{addrs.data.addresses.map(a => <option key={a.id} value={a.id}>{a.label} — {a.street}, {a.city} ({a.zone_name})</option>)}</select></Field>
              <button className="link" onClick={() => setAdding(true)}>Ajouter une autre adresse (domicile ou chantier)</button></>}
            {(adding || (addrs.data && !addrs.data.addresses.length)) && <AddressForm onSaved={a => { setAdding(false); setAddrId(String(a.id)); addrs.reload(); }} onCancel={addrs.data && addrs.data.addresses.length ? () => setAdding(false) : null} />}
            <Field label="Date de livraison souhaitée" hint="Optionnel. Nous confirmons la date après préparation."><input type="date" min={tomorrow} value={date} onChange={e => setDate(e.target.value)} /></Field>
            <Field label="Instructions pour le livreur"><textarea rows="2" maxLength="500" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Point de repère, personne à contacter sur le chantier…" /></Field>
          </div>
          {isPro && <div className="card"><h3>Mode de règlement</h3>
            <label className="row"><input type="radio" checked={plan === 'full'} onChange={() => setPlan('full')} /> Paiement intégral</label>
            <label className="row"><input type="radio" checked={plan === 'deposit'} onChange={() => setPlan('deposit')} /> Acompte, solde avant expédition</label>
            {plan === 'deposit' && <Field label={`Acompte : ${pct} %`}><input type="range" min="10" max="90" step="5" value={pct} onChange={e => setPct(e.target.value)} /></Field>}</div>}
        </div>
        <aside className="summary" aria-label="Récapitulatif">
          <h3>Récapitulatif</h3>
          <div className="row" style={{ flexWrap: 'nowrap', marginBottom: 12 }}><input aria-label="Code promo" placeholder="Code promo" value={promo} onChange={e => setPromo(e.target.value.toUpperCase())} /><button className="btn ghost small" onClick={() => setApplied(promo)}>Appliquer</button></div>
          {c.promo_error && <div className="alert bad">{c.promo_error}</div>}
          <div className="l"><span>Sous-total</span><span>{fcfa(c.subtotal)}</span></div>
          {c.discount > 0 && <div className="l"><span>Remise {c.promo_code}</span><span>- {fcfa(c.discount)}</span></div>}
          <div className="l"><span>Livraison{c.zone ? ` (${c.zone})` : ''}</span><span>{addrId ? (c.delivery_fee ? fcfa(c.delivery_fee) : 'Offerte') : 'selon adresse'}</span></div>
          <div className="l total"><span>Total</span><span>{fcfa(c.total)}</span></div>
          {plan === 'deposit' && <p className="muted">Acompte à payer maintenant : {fcfa(Math.ceil(c.total * pct / 100))}</p>}
          {issues && <div className="alert warn">Certains articles dépassent le stock disponible. Ajustez les quantités.</div>}
          <ErrorBox error={err} />
          <button className="btn block" disabled={busy || !addrId || issues} onClick={place}>{busy ? 'Validation…' : 'Valider la commande'}</button>
          <p className="muted" style={{ fontSize: '.85rem', marginTop: 10 }}>Le stock est réservé à la validation. Vous choisissez ensuite votre moyen de paiement.</p>
        </aside>
      </div>
    </div>
  );
}
