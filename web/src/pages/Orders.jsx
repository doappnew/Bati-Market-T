import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useApp } from '../store';
import { useLoad, Loading, ErrorBox, Empty, Badge, ORDER_STATUS, SERVICE_STATUS, fcfa, dateFr } from '../ui';

export default function Orders() {
  const { user } = useApp(); const nav = useNavigate(); const [tab, setTab] = useState('orders');
  const o = useLoad(() => user ? api.get('/api/orders') : Promise.resolve(null), [user && user.id]);
  const s = useLoad(() => user ? api.get('/api/service-requests') : Promise.resolve(null), [user && user.id]);
  if (user === undefined) return <Loading />;
  if (!user) return <div className="pad"><Empty title="Connectez-vous pour suivre vos commandes" action={<button className="btn" onClick={() => nav('/profil', { state: { from: '/commandes' } })}>Se connecter</button>}>Commandes de produits et demandes de services au même endroit.</Empty></div>;
  const cur = tab === 'orders' ? o : s;
  return (<div className="pad"><h1>Commandes</h1>
    <div className="seg" role="tablist"><button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>Produits</button>
      <button role="tab" aria-selected={tab === 'services'} className={tab === 'services' ? 'on' : ''} onClick={() => setTab('services')}>Services</button></div>
    <ErrorBox error={cur.error} />{cur.loading ? <Loading /> : tab === 'orders'
      ? (o.data.orders.length ? o.data.orders.map(x => <Link className="oline" key={x.id} to={`/compte/commandes/${x.id}`}><div><b>{x.number}</b><small>{dateFr(x.created_at)}</small></div><div className="right"><b>{fcfa(x.total)}</b><Badge map={ORDER_STATUS} k={x.status} /></div></Link>)
        : <Empty title="Aucune commande" action={<Link className="btn" to="/produits">Ouvrir la boutique</Link>}>Vos commandes et leur livraison apparaîtront ici.</Empty>)
      : (s.data.requests.length ? s.data.requests.map(x => <Link className="oline" key={x.id} to={`/services/demandes/${x.id}`}><div><b>{x.service_name}</b><small>{x.number} · {dateFr(x.created_at)}</small></div><div className="right">{x.quote_amount ? <b>{fcfa(x.quote_amount)}</b> : null}<Badge map={SERVICE_STATUS} k={x.status} /></div></Link>)
        : <Empty title="Aucune demande de service" action={<Link className="btn" to="/services">Voir les services</Link>}>Demandez un devis pour vos travaux.</Empty>)}
  </div>);
}
