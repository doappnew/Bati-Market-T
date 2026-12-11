import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useApp } from '../store';
import { useLoad, Loading, ErrorBox, Field, Badge, SERVICE_STATUS, fcfa, dateTimeFr } from '../ui';

const H1 = ({ children, actions }) => <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}><h1 style={{ margin: 0 }}>{children}</h1><div className="row">{actions}</div></div>;
const toMilli = v => Math.round(Number(String(v).replace(',', '.')) * 1000);

export function ServiceRequestsAdmin() {
  const [status, setStatus] = useState('');
  const { data, loading, error } = useLoad(() => api.get('/api/admin/service-requests' + qs({ status })), [status]);
  return (<><H1 actions={<select value={status} onChange={e => setStatus(e.target.value)} aria-label="Filtrer par statut"><option value="">Tous les statuts</option>{Object.entries(SERVICE_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>}>Demandes de services</H1>
    <ErrorBox error={error} />{loading ? <Loading /> : <div className="table-wrap"><table className="t"><thead><tr><th>N°</th><th>Service</th><th>Client</th><th>Date</th><th>Statut</th><th className="num">Devis</th></tr></thead>
      <tbody>{data.requests.map(r => <tr key={r.id}><td><Link to={`/admin/demandes/${r.id}`}>{r.number}</Link></td><td>{r.service_name}<br /><small className="muted">{r.title}</small></td><td>{r.customer_name}</td><td>{dateTimeFr(r.created_at)}</td><td><Badge map={SERVICE_STATUS} k={r.status} /></td><td className="num">{r.quote_amount ? fcfa(r.quote_amount) : '—'}</td></tr>)}
        {!data.requests.length && <tr><td colSpan="6" className="muted">Aucune demande.</td></tr>}</tbody></table></div>}</>);
}

export function ServiceRequestAdmin() {
  const { id } = useParams(); const { toast } = useApp();
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/admin/service-requests/${id}`), [id]);
  const [q, setQ] = useState({ amount: '', details: '', valid_until: '' }); const [sch, setSch] = useState({ at: '', note: '' }); const [err, setErr] = useState(null);
  if (loading) return <Loading />; if (error) return <ErrorBox error={error} />;
  const r = data.request;
  const run = async (fn, ok) => { setErr(null); try { await fn(); toast(ok); reload(); } catch (e) { setErr(e); } };
  const sendQuote = e => { e.preventDefault(); run(() => api.post(`/api/admin/service-requests/${r.id}/quote`, { amount: toMilli(q.amount), details: q.details, valid_until: q.valid_until || undefined }), 'Devis envoyé au client'); };
  const schedule = e => { e.preventDefault(); run(() => api.post(`/api/admin/service-requests/${r.id}/schedule`, { scheduled_for: new Date(sch.at).toISOString(), note: sch.note || undefined }), 'Intervention planifiée'); };
  const setS = (status, note) => run(() => api.post(`/api/admin/service-requests/${r.id}/status`, { status, note }), 'Statut mis à jour');
  return (<><H1 actions={<>{r.quote_amount > 0 && <a className="btn ghost small" href={`/api/admin/service-requests/${r.id}/quote.pdf`}>Devis (PDF)</a>}<Link className="btn ghost small" to="/admin/demandes">Retour</Link></>}>{r.number}</H1><ErrorBox error={err} />
    <div className="card"><div className="row"><b>{r.service_name}</b><Badge map={SERVICE_STATUS} k={r.status} /></div><p><b>{r.title}</b></p><p style={{ whiteSpace: 'pre-wrap' }}>{r.description}</p>
      <p className="muted">{r.customer_name} · {r.customer_email} · {r.phone}<br />{r.address}, {r.city}{r.desired_date ? ` · souhaité le ${r.desired_date}` : ''}{r.budget ? ` · budget ${fcfa(r.budget)}` : ''}</p></div>
    {['requested', 'quoted'].includes(r.status) && <form className="card" onSubmit={sendQuote}><h3>{r.status === 'quoted' ? 'Modifier le devis' : 'Établir le devis'}</h3>
      <div className="form-grid"><Field label="Montant en π" hint="Ex. 0,5 ou 2"><input required inputMode="decimal" value={q.amount} onChange={e => setQ({ ...q, amount: e.target.value })} /></Field>
        <Field label="Valable jusqu'au"><input type="date" value={q.valid_until} onChange={e => setQ({ ...q, valid_until: e.target.value })} /></Field></div>
      <Field label="Détail du devis"><textarea required rows="4" minLength="3" value={q.details} onChange={e => setQ({ ...q, details: e.target.value })} placeholder="Main d'œuvre, matériaux, durée estimée…" /></Field>
      <div className="row"><button className="btn">Envoyer le devis au client</button>{r.status === 'quoted' && <span className="muted">Devis actuel : {fcfa(r.quote_amount)}</span>}</div></form>}
    {['paid', 'scheduled'].includes(r.status) && <form className="card" onSubmit={schedule}><h3>{r.status === 'paid' ? 'Planifier le service' : 'Replanifier'}</h3><p>Payé : <b>{fcfa(r.amount_paid)}</b></p>
      <div className="form-grid"><Field label="Date et heure"><input required type="datetime-local" value={sch.at} onChange={e => setSch({ ...sch, at: e.target.value })} /></Field>
        <Field label="Note pour le client"><input value={sch.note} onChange={e => setSch({ ...sch, note: e.target.value })} placeholder="Équipe, matériel à prévoir…" /></Field></div><button className="btn">Confirmer la date</button>
      {r.scheduled_for && <p className="muted">Actuellement : {dateTimeFr(r.scheduled_for)}</p>}</form>}
    <div className="card"><h3>Avancement</h3><div className="row">
      {['paid', 'scheduled'].includes(r.status) && <button className="btn ghost small" onClick={() => setS('in_progress')}>Démarrer les travaux</button>}
      {r.status === 'in_progress' && <button className="btn small" onClick={() => setS('completed')}>Marquer terminé</button>}
      {['requested', 'quoted'].includes(r.status) && <button className="btn ghost small" onClick={() => setS('declined', 'Demande refusée')}>Refuser la demande</button>}</div></div>
    <div className="card"><h3>Historique</h3><ul>{r.events.map((e, i) => <li key={i}>{dateTimeFr(e.created_at)} — {e.note || e.status}</li>)}</ul>
      {r.payments.length > 0 && <><h3>Paiements</h3><ul>{r.payments.map(p => <li key={p.reference}>{p.purpose === 'request_fee' ? 'Frais de demande' : 'Devis'} — {fcfa(p.amount)} — {p.status}{p.status === 'succeeded' && <> — <a href={`/api/payments/${p.reference}/receipt.pdf`} target="_blank" rel="noopener">reçu PDF</a></>}</li>)}</ul></>}</div></>);
}

function FeeSetting() {
  const { toast } = useApp(); const { data, reload } = useLoad(() => api.get('/api/admin/settings')); const [v, setV] = useState(null);
  if (!data) return null; const val = v ?? (data.service_request_fee / 1000);
  const save = async e => { e.preventDefault(); try { await api.put('/api/admin/settings', { service_request_fee: toMilli(val) }); toast('Frais de demande enregistrés'); setV(null); reload(); } catch (er) { toast(er.message, 'bad'); } };
  return <form className="card" onSubmit={save}><h3>Frais de demande de devis</h3><p className="muted">Montant payé par le client avant l'envoi de toute demande de devis, distinct du prix des travaux.</p>
    <div className="row"><Field label="Montant en π (0 pour désactiver)"><input inputMode="decimal" value={val} onChange={e => setV(e.target.value)} /></Field><button className="btn">Enregistrer</button></div></form>;
}

export function ServicesAdmin() {
  const { toast } = useApp(); const { data, loading, reload } = useLoad(() => api.get('/api/admin/services')); const [s, setS] = useState(null); const [err, setErr] = useState(null);
  const save = async e => {
    e.preventDefault(); setErr(null);
    const b = { name: s.name, description: s.description || '', image_url: s.image_url || null, from_price: s.from_price === '' || s.from_price == null ? null : toMilli(s.from_price) / 1000 * 1000, sort_order: Number(s.sort_order) || 0, is_active: s.is_active !== false };
    try { s.id ? await api.put(`/api/admin/services/${s.id}`, b) : await api.post('/api/admin/services', b); toast('Service enregistré'); setS(null); reload(); } catch (er) { setErr(er); }
  };
  return (<><H1 actions={<button className="btn" onClick={() => setS({ name: '', description: '', is_active: true })}>Nouveau service</button>}>Catalogue des services</H1>
    <FeeSetting />
    {loading ? <Loading /> : <div className="table-wrap"><table className="t"><thead><tr><th>Service</th><th>Ordre</th><th>Actif</th><th></th></tr></thead><tbody>{data.services.map(x => <tr key={x.id}><td>{x.name}</td><td>{x.sort_order}</td><td>{x.is_active ? 'Oui' : 'Non'}</td><td><button className="link" onClick={() => setS({ ...x, from_price: x.from_price == null ? '' : x.from_price / 1000 })}>Modifier</button></td></tr>)}</tbody></table></div>}
    {s && <form className="card" onSubmit={save}><h3>{s.id ? 'Modifier le service' : 'Nouveau service'}</h3><ErrorBox error={err} />
      <div className="form-grid"><Field label="Nom"><input required value={s.name} onChange={e => setS({ ...s, name: e.target.value })} /></Field>
        <Field label="Image (chemin ou URL)"><input value={s.image_url || ''} onChange={e => setS({ ...s, image_url: e.target.value })} placeholder="/img/produits/peinture.jpg" /></Field>
        <Field label="Ordre d'affichage"><input inputMode="numeric" value={s.sort_order ?? 0} onChange={e => setS({ ...s, sort_order: e.target.value })} /></Field>
        <Field label="À partir de (π, facultatif)"><input inputMode="decimal" value={s.from_price ?? ''} onChange={e => setS({ ...s, from_price: e.target.value })} /></Field></div>
      <Field label="Description"><textarea rows="3" value={s.description || ''} onChange={e => setS({ ...s, description: e.target.value })} /></Field>
      <label className="row"><input type="checkbox" checked={s.is_active !== false} onChange={e => setS({ ...s, is_active: e.target.checked })} /> Visible dans l'application</label>
      <div className="row"><button className="btn">Enregistrer</button><button type="button" className="btn ghost" onClick={() => setS(null)}>Annuler</button></div></form>}</>);
}
