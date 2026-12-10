import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useLoad, Loading, ErrorBox, dateTimeFr, dateFr } from '../ui';

const LABEL = { assigned: 'Transporteur affecté', picked_up: 'Colis récupéré', in_transit: 'En route', delivered: 'Livré', failed: 'Livraison non aboutie' };
export default function Track() {
  const { code } = useParams(); const nav = useNavigate(); const [v, setV] = useState(code || '');
  const { data, loading, error } = useLoad(() => code ? api.get(`/api/track/${code}`) : Promise.resolve(null), [code]);
  return (
    <div className="wrap section" style={{ maxWidth: 720 }}>
      <h1 style={{ fontSize: '2.6rem' }}>Suivre une livraison</h1>
      <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={e => { e.preventDefault(); nav(`/suivi/${v.trim().toUpperCase()}`); }}>
        <input aria-label="Code de suivi" placeholder="Code de suivi (ex. BM1A2B3C4D)" value={v} onChange={e => setV(e.target.value)} /><button className="btn">Suivre</button></form>
      <div className="spacer" />
      {loading && code && <Loading />}<ErrorBox error={error} />
      {data && <div className="card"><h3>Commande {data.delivery.number} — {data.delivery.city}</h3><p className="muted">Livraison prévue : {dateFr(data.delivery.scheduled_for)}</p>
        <ul className="tl">{data.events.map((e, i) => <li key={i}><strong>{LABEL[e.status] || e.status}</strong> <small className="muted">{dateTimeFr(e.created_at)}</small>{e.note && <div>{e.note}</div>}</li>)}</ul></div>}
    </div>
  );
}
