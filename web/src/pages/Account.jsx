import { useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate, useParams, useSearchParams, Navigate } from 'react-router-dom';
import { api } from '../api';
import { useApp } from '../store';
import { payWithPi } from '../pi';
import { useLoad, Loading, ErrorBox, Empty, Field, Badge, ORDER_STATUS, QUOTE_STATUS, PAY_STATUS, fcfa, dateFr, dateTimeFr, UNIT } from '../ui';

export function AddressForm({ initial, onSaved, onCancel }) {
  const { toast, user } = useApp();
  const zones = useLoad(() => api.get('/api/delivery-zones'));
  const [f, setF] = useState(initial || { label: 'Chantier', kind: 'site', recipient: user ? user.full_name : '', phone: user && user.phone || '', city: '', zone_id: '', street: '', landmark: '', is_default: false });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const up = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async e => {
    e.preventDefault(); e.stopPropagation(); setBusy(true); setErr(null);
    const body = { ...f, zone_id: Number(f.zone_id), landmark: f.landmark || undefined };
    delete body.id; delete body.user_id; delete body.created_at; delete body.zone_name; delete body.lat; delete body.lng;
    try { const r = initial ? await api.put(`/api/auth/addresses/${initial.id}`, body) : await api.post('/api/auth/addresses', body); toast('Adresse enregistrée'); onSaved(r.address); } catch (er) { setErr(er); } finally { setBusy(false); }
  };
  const zone = zones.data && zones.data.zones.find(z => z.id === Number(f.zone_id));
  return (
    <div className="card" style={{ background: 'var(--grey)' }}><h3>{initial ? 'Modifier l\'adresse' : 'Nouvelle adresse'}</h3><ErrorBox error={err} />
      <div className="form-grid">
        <Field label="Nom de l'adresse"><input required value={f.label} onChange={up('label')} /></Field>
        <Field label="Type"><select value={f.kind} onChange={up('kind')}><option value="home">Domicile</option><option value="site">Chantier</option></select></Field>
        <Field label="Personne à contacter"><input required value={f.recipient} onChange={up('recipient')} /></Field>
        <Field label="Téléphone"><input required type="tel" value={f.phone} onChange={up('phone')} placeholder="+225 07 00 00 00 00" /></Field>
        <Field label="Zone de livraison"><select required value={f.zone_id} onChange={e => { const z = zones.data.zones.find(z => z.id === Number(e.target.value)); setF({ ...f, zone_id: e.target.value, city: z ? z.city : f.city }); }}>
          <option value="">Choisir…</option>{zones.data && zones.data.zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>
        <Field label="Ville"><input required value={f.city} onChange={up('city')} /></Field>
        <Field label="Rue, quartier, parcelle"><input required value={f.street} onChange={up('street')} /></Field>
        <Field label="Point de repère"><input value={f.landmark || ''} onChange={up('landmark')} placeholder="Près de l'école, portail bleu…" /></Field>
      </div>
      {zone && <p className="muted">Frais de base : {fcfa(zone.base_fee)}{zone.free_above ? ` · livraison offerte dès ${fcfa(zone.free_above)} d'achats` : ''} (+ supplément selon le poids).</p>}
      <label className="row"><input type="checkbox" checked={f.is_default} onChange={up('is_default')} /> Adresse par défaut</label>
      <div className="row" style={{ marginTop: 12 }}><button type="button" className="btn" disabled={busy} onClick={save}>Enregistrer</button>{onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Annuler</button>}</div>
    </div>
  );
}

function Dashboard() {
  const { user } = useApp(); const { data } = useLoad(() => api.get('/api/dashboard')); const orders = useLoad(() => api.get('/api/orders'));
  return (<>
    <h1 style={{ fontSize: '2.4rem' }}>Bonjour {user.full_name.split(' ')[0]}</h1>
    {user.role === 'pro' && user.pro_status === 'pending' && <div className="alert warn">Votre compte professionnel est en cours de validation. Les tarifs pro s'activeront dès son approbation.</div>}
    {user.role === 'pro' && user.pro_status === 'rejected' && <div className="alert bad">Votre demande de compte professionnel n'a pas été acceptée. Contactez-nous pour plus d'informations.</div>}
    {data && <div className="kpis"><div className="kpi"><small>Commandes</small><b>{data.stats.orders}</b></div><div className="kpi"><small>En cours</small><b>{data.stats.in_progress}</b></div>
      <div className="kpi"><small>Total acheté</small><b>{fcfa(data.stats.spent)}</b></div><div className="kpi"><small>Points fidélité</small><b>{data.loyalty_points}</b></div></div>}
    <div className="card"><h3>Dernières commandes</h3>{orders.data && (orders.data.orders.length ? <OrdersTable orders={orders.data.orders.slice(0, 5)} /> : <Empty title="Aucune commande">Votre première commande apparaîtra ici avec son suivi.</Empty>)}</div>
    <div className="card"><h3>Parrainage</h3><p>Partagez votre code <strong>{user.referral_code}</strong> ou ce lien : <code>{location.origin}/inscription?parrain={user.referral_code}</code></p></div>
  </>);
}
const OrdersTable = ({ orders }) => (
  <div className="table-wrap"><table className="t"><thead><tr><th>Commande</th><th>Date</th><th>Statut</th><th>Paiement</th><th className="num">Total</th></tr></thead>
    <tbody>{orders.map(o => <tr key={o.id}><td><Link to={`/compte/commandes/${o.id}`}>{o.number}</Link></td><td>{dateFr(o.created_at)}</td><td><Badge map={ORDER_STATUS} k={o.status} /></td><td>{PAY_STATUS[o.payment_status]}</td><td className="num">{fcfa(o.total)}</td></tr>)}</tbody></table></div>
);
function Orders() { const { data, loading, error } = useLoad(() => api.get('/api/orders'));
  return <><h1 style={{ fontSize: '2.4rem' }}>Mes commandes</h1><ErrorBox error={error} />{loading ? <Loading /> : data.orders.length ? <OrdersTable orders={data.orders} /> : <Empty title="Aucune commande" action={<Link className="btn" to="/produits">Voir le catalogue</Link>}>Vos commandes et leur suivi apparaîtront ici.</Empty>}</>; }

function PayPanel({ order, onDone }) {
  const { toast } = useApp(); const { data } = useLoad(() => api.get('/api/payments/methods')); const [busy, setBusy] = useState(false);
  const remaining = order.total - order.amount_paid;
  const nextAmount = order.payment_plan === 'deposit' && order.amount_paid === 0 ? Math.ceil(order.total * order.deposit_pct / 100) : remaining;
  const pay = async (provider, method) => {
    setBusy(true);
    if (provider === 'pi') {
      try { const t = await api.post(`/api/pi/orders/${order.id}/intent`); await payWithPi(t); toast('Paiement confirmé'); onDone(); }
      catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
      return;
    }
    try { const r = await api.post('/api/payments/initiate', { order_id: order.id, provider, method }); if (r.checkoutUrl.startsWith('http')) window.location.href = r.checkoutUrl; else onDone(); }
    catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  if (!data) return null;
  const list = data.providers;
  return (
    <div className="card" id="payer"><h3>Payer {fcfa(nextAmount)}</h3>
      {order.payment_plan === 'deposit' && <p className="muted">{order.amount_paid === 0 ? `Acompte de ${order.deposit_pct} %. Le solde (${fcfa(order.total - nextAmount)}) est à régler avant l'expédition.` : 'Solde de votre commande.'}</p>}
      {list.length ? <div className="row">{list.map(p => <button key={p.name} className="btn" disabled={busy} onClick={() => pay(p.name)}>{p.label}</button>)}</div>
        : <div className="alert info">Le paiement en ligne n'est pas encore activé sur la plateforme. Votre commande est conservée et le stock réservé 24 h. Contactez-nous pour régler par Mobile Money, virement ou espèces : notre équipe enregistrera votre paiement.</div>}
      {list.length > 0 && <p className="muted" style={{ fontSize: '.85rem' }}>Le paiement en π s'ouvre dans Pi Browser. Votre commande n'est marquée payée qu'après confirmation serveur.</p>}
    </div>
  );
}

function OrderDetail() {
  const { id } = useParams(); const [sp] = useSearchParams(); const { toast, refresh } = useApp(); const nav = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/orders/${id}`), [id]);
  const [code, setCode] = useState(''); const [rv, setRv] = useState({}); const [open, setOpen] = useState(false);
  useEffect(() => { // retour du prestataire : confirmation côté serveur
    if (!data || sp.get('paiement') !== 'retour') return;
    const pend = data.payments.filter(p => p.status === 'pending' && p.kind === 'payment').pop();
    if (pend) api.post(`/api/payments/${pend.reference}/sync`).then(() => { reload(); refresh(); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data && data.order.id]);
  if (loading) return <Loading />; if (error) return <ErrorBox error={error} />;
  const { order: o, items, history, payments, delivery, invoice, confirmation_code } = data;
  const canPay = ['pending_payment', 'payment_in_progress', 'paid', 'confirmed', 'preparing', 'ready_to_ship'].includes(o.status) && o.payment_status !== 'paid' && o.payment_status !== 'refunded';
  const act = async (fn, ok) => { try { await fn(); toast(ok); reload(); refresh(); } catch (e) { toast(e.message, 'bad'); } };
  const openPdf = url => window.open(url, '_blank', 'noopener');
  const review = async pid => { const v = rv[pid]; if (!v || !v.rating) return; await act(() => api.post(`/api/products/${pid}/reviews`, { rating: Number(v.rating), comment: v.comment || undefined }), 'Merci pour votre avis'); };
  return (<>
    <div className="row"><h1 style={{ fontSize: '2.2rem', margin: 0 }}>Commande {o.number}</h1><Badge map={ORDER_STATUS} k={o.status} /><span className="muted">{PAY_STATUS[o.payment_status]}</span></div>
    <p className="muted">Passée le {dateTimeFr(o.created_at)}</p>
    {o.status === 'pending_payment' && <div className="alert warn">En attente de paiement : le stock est réservé pendant 24 h.</div>}
    {canPay && <PayPanel order={o} onDone={reload} />}
    {confirmation_code && <div className="alert info"><strong>Code de réception : {confirmation_code}</strong><br />Communiquez-le au livreur uniquement quand vous avez vérifié la marchandise. Vous pouvez aussi le saisir ci-dessous.
      <div className="row" style={{ marginTop: 8 }}><input style={{ maxWidth: 160 }} value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="Code" aria-label="Code de réception" /><button className="btn small" onClick={() => act(() => api.post(`/api/orders/${o.id}/confirm-receipt`, { code }), 'Réception confirmée')}>Confirmer la réception</button></div></div>}
    <div className="card"><h3>Articles</h3><div className="table-wrap"><table className="t"><thead><tr><th>Produit</th><th className="num">Qté</th><th className="num">Prix unitaire</th><th className="num">Total</th></tr></thead>
      <tbody>{items.map(i => <tr key={i.id}><td><Link to={`/produit/${i.slug}`}>{i.name}</Link><br /><small className="muted">{i.sku}</small>
        {o.status === 'delivered' && <div><button className="link" onClick={() => setOpen(open === i.product_id ? false : i.product_id)}>Donner mon avis</button>
          {open === i.product_id && <div className="row" style={{ marginTop: 6 }}><select style={{ width: 90 }} aria-label="Note" value={(rv[i.product_id] || {}).rating || ''} onChange={e => setRv({ ...rv, [i.product_id]: { ...rv[i.product_id], rating: e.target.value } })}><option value="">Note</option>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} ★</option>)}</select>
            <input style={{ flex: 1, minWidth: 160 }} placeholder="Commentaire" value={(rv[i.product_id] || {}).comment || ''} onChange={e => setRv({ ...rv, [i.product_id]: { ...rv[i.product_id], comment: e.target.value } })} /><button className="btn small" onClick={() => review(i.product_id)}>Publier</button></div>}</div>}</td>
        <td className="num">{i.quantity} {UNIT[i.unit]}</td><td className="num">{fcfa(i.unit_price)}</td><td className="num">{fcfa(i.line_total)}</td></tr>)}</tbody></table></div>
      <div className="right" style={{ marginTop: 12 }}><div>Sous-total : {fcfa(o.subtotal)}</div>{o.discount > 0 && <div>Remise {o.promo_code} : - {fcfa(o.discount)}</div>}<div>Livraison : {fcfa(o.delivery_fee)}</div><h3>Total : {fcfa(o.total)}</h3><div>Payé : {fcfa(o.amount_paid)}{o.amount_refunded > 0 && ` · remboursé : ${fcfa(o.amount_refunded)}`}</div></div>
      <div className="row" style={{ marginTop: 12 }}>{invoice && <button className="btn ghost small" onClick={() => openPdf(`/api/orders/${o.id}/invoice.pdf`)}>Facture {invoice.number} (PDF)</button>}
        <button className="btn ghost small" onClick={() => act(async () => { await api.post(`/api/orders/${o.id}/reorder`); nav('/panier'); }, 'Articles ajoutés au panier')}>Commander à nouveau</button>
        {['pending_payment', 'payment_in_progress'].includes(o.status) && o.amount_paid === 0 && <button className="btn danger small" onClick={() => window.confirm('Annuler cette commande ?') && act(() => api.post(`/api/orders/${o.id}/cancel`), 'Commande annulée')}>Annuler la commande</button>}</div></div>
    <div className="card"><h3>Livraison</h3><p><strong>{o.ship_snapshot.recipient}</strong> · {o.ship_snapshot.phone}<br />{o.ship_snapshot.street}, {o.ship_snapshot.city} {o.ship_snapshot.landmark && `(${o.ship_snapshot.landmark})`}</p>
      {delivery ? <p>Transporteur : {delivery.carrier_name} ({delivery.vehicle}){delivery.carrier_phone && ` · ${delivery.carrier_phone}`}<br />Prévue le {dateFr(delivery.scheduled_for)} · Suivi : <Link to={`/suivi/${delivery.tracking_code}`}>{delivery.tracking_code}</Link></p> : <p className="muted">Un transporteur sera affecté après confirmation.</p>}</div>
    {payments.length > 0 && <div className="card"><h3>Paiements</h3><div className="table-wrap"><table className="t"><thead><tr><th>Date</th><th>Nature</th><th>Moyen</th><th>Statut</th><th className="num">Montant</th><th>Reçu</th></tr></thead>
      <tbody>{payments.map(p => <tr key={p.id}><td>{dateTimeFr(p.created_at)}</td><td>{p.kind === 'refund' ? 'Remboursement' : { full: 'Intégral', deposit: 'Acompte', balance: 'Solde' }[p.purpose]}</td><td>{p.method || p.provider}</td><td>{{ succeeded: 'Confirmé', pending: 'En attente', failed: 'Échoué', cancelled: 'Annulé' }[p.status]}{p.failure_reason && <small className="muted"> — {p.failure_reason}</small>}</td>
        <td className="num">{fcfa(p.amount)}</td><td>{p.receipt_number && <button className="link" onClick={() => openPdf(`/api/payments/${p.reference}/receipt.pdf`)}>{p.receipt_number}</button>}</td></tr>)}</tbody></table></div></div>}
    <div className="card"><h3>Suivi</h3><ul className="tl">{history.map((h, i) => <li key={i}><Badge map={ORDER_STATUS} k={h.status} /> <small className="muted">{dateTimeFr(h.created_at)}</small>{h.note && <div>{h.note}</div>}</li>)}</ul>
      {delivery && delivery.events && <ul className="tl" style={{ marginTop: 12 }}>{delivery.events.map((e, i) => <li key={i}>Livraison : {e.status} <small className="muted">{dateTimeFr(e.at)}</small>{e.note && <div>{e.note}</div>}</li>)}</ul>}</div>
  </>);
}

function Quotes() { const { data, loading } = useLoad(() => api.get('/api/quotes'));
  return <><div className="row"><h1 style={{ fontSize: '2.4rem', margin: 0 }}>Mes devis</h1><Link className="btn small" to="/devis">Nouvelle demande</Link></div><div className="spacer" />
    {loading ? <Loading /> : data.quotes.length ? <div className="table-wrap"><table className="t"><thead><tr><th>Devis</th><th>Projet</th><th>Statut</th><th>Valable jusqu'au</th><th className="num">Total</th></tr></thead>
      <tbody>{data.quotes.map(q => <tr key={q.id}><td><Link to={`/compte/devis/${q.id}`}>{q.number}</Link></td><td>{q.project_title}</td><td><Badge map={QUOTE_STATUS} k={q.status} /></td><td>{dateFr(q.valid_until)}</td><td className="num">{q.total ? fcfa(q.total) : '—'}</td></tr>)}</tbody></table></div>
      : <Empty title="Aucun devis" action={<Link className="btn" to="/devis">Demander un devis</Link>}>Listez vos matériaux et recevez un devis chiffré.</Empty>}</>; }

function QuoteDetail() {
  const { id } = useParams(); const { toast } = useApp(); const nav = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/quotes/${id}`), [id]);
  const addrs = useLoad(() => api.get('/api/auth/addresses')); const [addr, setAddr] = useState(''); const [adding, setAdding] = useState(false);
  if (loading) return <Loading />; if (error) return <ErrorBox error={error} />;
  const { quote: q, items, attachments } = data; const priced = ['sent', 'accepted', 'declined', 'expired', 'converted'].includes(q.status);
  const accept = async () => { try { const r = await api.post(`/api/quotes/${q.id}/accept`, { address_id: Number(addr || (addrs.data.addresses[0] || {}).id) }); toast('Devis accepté : commande créée'); nav(`/compte/commandes/${r.order.id}`); } catch (e) { toast(e.message, 'bad'); } };
  return (<>
    <div className="row"><h1 style={{ fontSize: '2.2rem', margin: 0 }}>Devis {q.number}</h1><Badge map={QUOTE_STATUS} k={q.status} /></div>
    <p className="muted">{q.project_title} · demandé le {dateFr(q.created_at)}</p>
    {!priced && <div className="alert info">Votre demande est en cours d'étude. Vous serez notifié dès que le devis est prêt.</div>}
    <div className="card"><div className="table-wrap"><table className="t"><thead><tr><th>Désignation</th><th className="num">Qté</th>{priced && <><th className="num">Prix unitaire</th><th className="num">Total</th></>}</tr></thead>
      <tbody>{items.map(i => <tr key={i.id}><td>{i.description}</td><td className="num">{i.quantity} {UNIT[i.unit]}</td>{priced && <><td className="num">{fcfa(i.unit_price)}</td><td className="num">{fcfa(i.line_total)}</td></>}</tr>)}</tbody></table></div>
      {priced && <div className="right" style={{ marginTop: 12 }}><div>Sous-total : {fcfa(q.subtotal)}</div>{q.discount > 0 && <div>Remise : - {fcfa(q.discount)}</div>}<div>Transport : {fcfa(q.transport_fee)}</div><h3>Total : {fcfa(q.total)}</h3><div className="muted">Valable jusqu'au {dateFr(q.valid_until)}</div></div>}
      {q.admin_notes && priced && <p className="alert info">{q.admin_notes}</p>}
      {attachments.length > 0 && <p>Pièces jointes : {attachments.map(a => <a key={a.id} href={`/api/quotes/${q.id}/attachments/${a.id}`} target="_blank" rel="noopener noreferrer" style={{ marginRight: 10 }}>{a.filename}</a>)}</p>}
      <div className="row">{priced && <button className="btn ghost small" onClick={() => window.open(`/api/quotes/${q.id}/pdf`, '_blank', 'noopener')}>Télécharger le PDF</button>}{q.order_id && <Link className="btn small" to={`/compte/commandes/${q.order_id}`}>Voir la commande</Link>}</div></div>
    {q.status === 'sent' && <div className="card"><h3>Accepter ce devis</h3>
      {addrs.data && addrs.data.addresses.length > 0 && !adding && <Field label="Adresse de livraison"><select value={addr} onChange={e => setAddr(e.target.value)}>{addrs.data.addresses.map(a => <option key={a.id} value={a.id}>{a.label} — {a.street}, {a.city}</option>)}</select></Field>}
      {(adding || (addrs.data && !addrs.data.addresses.length)) && <AddressForm onSaved={a => { setAdding(false); setAddr(String(a.id)); addrs.reload(); }} onCancel={addrs.data.addresses.length ? () => setAdding(false) : null} />}
      <div className="row"><button className="btn" disabled={!addrs.data || !addrs.data.addresses.length} onClick={accept}>Accepter et commander</button>
        <button className="btn ghost" onClick={async () => { await api.post(`/api/quotes/${q.id}/decline`); toast('Devis refusé'); reload(); }}>Refuser</button>{!adding && <button className="link" onClick={() => setAdding(true)}>Nouvelle adresse</button>}</div>
      <p className="muted">Les prix du devis sont figés. La commande réserve le stock, puis vous réglez en une fois ou par acompte (comptes pro).</p></div>}
  </>);
}

function Addresses() {
  const { data, loading, reload } = useLoad(() => api.get('/api/auth/addresses')); const [edit, setEdit] = useState(null); const { toast } = useApp();
  return <><h1 style={{ fontSize: '2.4rem' }}>Mes adresses</h1>
    {loading ? <Loading /> : <>{data.addresses.map(a => <div className="card" key={a.id}><div className="row"><strong>{a.label}</strong>{a.is_default && <span className="badge ok">Par défaut</span>}<span className="badge muted">{a.kind === 'site' ? 'Chantier' : 'Domicile'}</span></div>
      <p>{a.recipient} · {a.phone}<br />{a.street}, {a.city} ({a.zone_name}){a.landmark && ` — ${a.landmark}`}</p>
      <div className="row"><button className="link" onClick={() => setEdit(a)}>Modifier</button><button className="link" onClick={async () => { try { await api.del(`/api/auth/addresses/${a.id}`); reload(); } catch (e) { toast(e.message, 'bad'); } }}>Supprimer</button></div></div>)}
      {edit ? <AddressForm initial={edit === 'new' ? null : edit} onSaved={() => { setEdit(null); reload(); }} onCancel={() => setEdit(null)} /> : <button className="btn" onClick={() => setEdit('new')}>Ajouter une adresse</button>}</>}</>;
}
function Favorites() { const { data, loading, reload } = useLoad(() => api.get('/api/favorites'));
  return <><h1 style={{ fontSize: '2.4rem' }}>Mes favoris</h1>{loading ? <Loading /> : data.favorites.length ? <div className="grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>{data.favorites.map(p => <div key={p.id} className="pcard"><Link to={`/produit/${p.slug}`} className="pimg"><img src={p.image} alt="" /></Link><div className="pbody"><h3>{p.name}</h3><div className="pprice"><strong>{fcfa(p.price)}</strong></div><button className="btn ghost small" onClick={async () => { await api.del(`/api/favorites/${p.id}`); reload(); }}>Retirer</button></div></div>)}</div> : <Empty title="Aucun favori">Marquez des produits avec ♡ pour les retrouver ici.</Empty>}</>; }
function Notifications() { const { refresh } = useApp(); const { data, loading } = useLoad(() => api.get('/api/notifications')); useEffect(() => { api.post('/api/notifications/read').then(refresh).catch(() => {}); /* eslint-disable-next-line */ }, []);
  return <><h1 style={{ fontSize: '2.4rem' }}>Notifications</h1>{loading ? <Loading /> : data.notifications.length ? data.notifications.map(n => <div className="card" key={n.id} style={n.read_at ? {} : { borderLeft: '5px solid var(--orange)' }}><strong>{n.link ? <Link to={n.link}>{n.title}</Link> : n.title}</strong> <small className="muted">{dateTimeFr(n.created_at)}</small>{n.body && <div>{n.body}</div>}</div>) : <Empty title="Aucune notification">Confirmations de commande, de paiement et de livraison apparaîtront ici.</Empty>}</>; }
function Complaints() { const { toast } = useApp(); const { data, loading, reload } = useLoad(() => api.get('/api/complaints')); const orders = useLoad(() => api.get('/api/orders'));
  const [f, setF] = useState({ order_id: '', subject: '', message: '' }); const [err, setErr] = useState(null);
  const send = async e => { e.preventDefault(); setErr(null); try { await api.post('/api/complaints', { ...f, order_id: f.order_id ? Number(f.order_id) : undefined }); toast('Réclamation envoyée'); setF({ order_id: '', subject: '', message: '' }); reload(); } catch (er) { setErr(er); } };
  return <><h1 style={{ fontSize: '2.4rem' }}>Réclamations</h1>
    <form className="card" onSubmit={send}><ErrorBox error={err} /><Field label="Commande concernée"><select value={f.order_id} onChange={e => setF({ ...f, order_id: e.target.value })}><option value="">Aucune en particulier</option>{orders.data && orders.data.orders.map(o => <option key={o.id} value={o.id}>{o.number}</option>)}</select></Field>
      <Field label="Objet"><input required minLength="3" value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} /></Field><Field label="Message" hint="10 caractères minimum"><textarea required minLength="10" rows="4" value={f.message} onChange={e => setF({ ...f, message: e.target.value })} /></Field><button className="btn">Envoyer</button></form>
    {!loading && data.complaints.map(c => <div className="card" key={c.id}><strong>{c.subject}</strong> <span className={`badge ${c.status === 'resolved' ? 'ok' : 'warn'}`}>{{ open: 'Ouverte', in_progress: 'En cours', resolved: 'Résolue' }[c.status]}</span><p>{c.message}</p>{c.response && <div className="alert info">Réponse : {c.response}</div>}</div>)}</>; }
function Profile() {
  const { user, refresh, toast } = useApp(); const [f, setF] = useState({ full_name: user.full_name, phone: user.phone || '', company_name: user.company_name || '' }); const [pw, setPw] = useState({ current_password: '', new_password: '' }); const [err, setErr] = useState(null);
  const save = async e => { e.preventDefault(); setErr(null); try { await api.patch('/api/auth/me', Object.fromEntries(Object.entries(f).filter(([, v]) => v))); await refresh(); toast('Profil mis à jour'); } catch (er) { setErr(er); } };
  const change = async e => { e.preventDefault(); setErr(null); try { await api.post('/api/auth/change-password', pw); setPw({ current_password: '', new_password: '' }); toast('Mot de passe modifié'); } catch (er) { setErr(er); } };
  return <><h1 style={{ fontSize: '2.4rem' }}>Profil et sécurité</h1><ErrorBox error={err} />
    <form className="card" onSubmit={save}><h3>Coordonnées</h3><div className="form-grid"><Field label="Nom complet"><input value={f.full_name} onChange={e => setF({ ...f, full_name: e.target.value })} /></Field><Field label="Téléphone"><input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></Field>
      {user.role === 'pro' && <Field label="Entreprise"><input value={f.company_name} onChange={e => setF({ ...f, company_name: e.target.value })} /></Field>}</div><p className="muted">E-mail : {user.email}</p><button className="btn">Enregistrer</button></form>
    {user.role === 'customer' && <div className="card"><h3>Compte professionnel</h3><p>Entreprise ou artisan ? Demandez l'accès aux prix professionnels, aux acomptes et aux commandes récurrentes.</p><Link className="btn ghost small" to="/compte/profil?pro=1" onClick={async e => { e.preventDefault(); const c = window.prompt('Nom de votre entreprise'); if (c) { try { await api.post('/api/auth/pro-request', { company_name: c }); await refresh(); toast('Demande envoyée'); } catch (er) { toast(er.message, 'bad'); } } }}>Demander un compte pro</Link></div>}
    <form className="card" onSubmit={change}><h3>Changer le mot de passe</h3><div className="form-grid"><Field label="Mot de passe actuel"><input type="password" autoComplete="current-password" required value={pw.current_password} onChange={e => setPw({ ...pw, current_password: e.target.value })} /></Field><Field label="Nouveau mot de passe" hint="8 caractères minimum, avec une lettre et un chiffre"><input type="password" autoComplete="new-password" required value={pw.new_password} onChange={e => setPw({ ...pw, new_password: e.target.value })} /></Field></div><button className="btn">Modifier</button></form></>;
}

export default function Account() {
  const { user } = useApp();
  if (user === undefined) return <Loading />;
  if (!user) return <Navigate to="/connexion" state={{ from: '/compte' }} replace />;
  const links = [['', 'Tableau de bord'], ['commandes', 'Commandes'], ['devis', 'Devis'], ['adresses', 'Adresses'], ['favoris', 'Favoris'], ['notifications', 'Notifications'], ['reclamations', 'Réclamations'], ['profil', 'Profil et sécurité']];
  return (
    <div className="wrap account">
      <nav className="sidemenu" aria-label="Espace client">{links.map(([p, l]) => <NavLink key={p} end to={`/compte${p ? '/' + p : ''}`} className={({ isActive }) => isActive || (p === 'commandes' && location.pathname.startsWith('/compte/commandes')) ? 'on' : ''}>{l}</NavLink>)}</nav>
      <div><Routes><Route index element={<Dashboard />} /><Route path="commandes" element={<Orders />} /><Route path="commandes/:id" element={<OrderDetail />} /><Route path="devis" element={<Quotes />} /><Route path="devis/:id" element={<QuoteDetail />} />
        <Route path="adresses" element={<Addresses />} /><Route path="favoris" element={<Favorites />} /><Route path="notifications" element={<Notifications />} /><Route path="reclamations" element={<Complaints />} /><Route path="profil" element={<Profile />} /></Routes></div>
    </div>
  );
}
