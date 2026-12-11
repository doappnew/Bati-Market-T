import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useApp } from '../store';
import { payWithPi } from '../pi';
import { useLoad, Loading, ErrorBox, Empty, Field, Badge, SERVICE_STATUS, fcfa, dateFr, dateTimeFr } from '../ui';

const needLogin = (nav, from) => nav('/profil', { state: { from } });

export function ServicesList() {
  const { data, loading, error } = useLoad(() => api.get('/api/services'));
  return (<div className="pad"><h1>Services</h1>
    <p className="muted">Choisissez un service, décrivez votre besoin : nous vous envoyons un devis, vous le réglez en π et nous planifions l'intervention.</p>
    <ErrorBox error={error} />{loading ? <Loading /> : <div className="svc-grid">{data.services.map(s => (
      <Link key={s.id} to={`/services/nouveau?service=${s.id}`} className="svc"><img src={s.image_url} alt="" loading="lazy" /><div><b>{s.name}</b><small>{s.description}</small></div></Link>))}</div>}
  </div>);
}

export function ServiceRequestForm() {
  const { user, toast } = useApp(); const nav = useNavigate(); const [sp] = useSearchParams();
  const { data } = useLoad(() => api.get('/api/services'));
  const feeQ = useLoad(() => api.get('/api/service-fee'));
  const [f, setF] = useState({ service_id: sp.get('service') || '', title: '', description: '', city: '', address: '', phone: user && user.phone || '', desired_date: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const up = k => e => setF({ ...f, [k]: e.target.value });
  if (user === undefined) return <Loading />;
  if (!user) return <div className="pad"><Empty title="Connectez-vous pour demander un devis" action={<button className="btn" onClick={() => needLogin(nav, '/services/nouveau' + location.search)}>Se connecter</button>}>Votre demande et votre devis restent dans votre espace Commandes.</Empty></div>;
  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api.post('/api/service-requests', { ...f, service_id: Number(f.service_id), desired_date: f.desired_date || undefined }); toast('Demande enregistrée : réglez les frais pour la transmettre'); nav(`/services/demandes/${r.request.id}`); }
    catch (er) { setErr(er); } finally { setBusy(false); }
  };
  return (<form className="pad card-form" onSubmit={submit}><h1>Demande de devis</h1><ErrorBox error={err} />
    <Field label="Service"><select required value={f.service_id} onChange={up('service_id')}><option value="">Choisir…</option>{data && data.services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
    <Field label="Titre de la demande"><input required minLength="3" maxLength="120" value={f.title} onChange={up('title')} placeholder="Ex. Peinture d'un salon de 30 m²" /></Field>
    <Field label="Description des travaux" hint="Surface, état actuel, matériaux souhaités, contraintes d'accès…"><textarea required minLength="10" rows="5" value={f.description} onChange={up('description')} /></Field>
    <Field label="Ville / commune"><input required value={f.city} onChange={up('city')} placeholder="Abidjan, Cocody" /></Field>
    <Field label="Adresse du chantier"><input required value={f.address} onChange={up('address')} placeholder="Quartier, rue, point de repère" /></Field>
    <Field label="Téléphone"><input required type="tel" value={f.phone} onChange={up('phone')} placeholder="+225 07 00 00 00 00" /></Field>
    <Field label="Date souhaitée (facultatif)"><input type="date" value={f.desired_date} min={new Date().toISOString().slice(0, 10)} onChange={up('desired_date')} /></Field>
    {feeQ.data && feeQ.data.fee > 0 && <div className="notice"><b>Frais de demande : {fcfa(feeQ.data.fee)}</b><p>Ces frais, à régler en π à l'étape suivante, permettent de transmettre votre demande à notre équipe. Ils sont distincts du prix des travaux, qui sera indiqué dans votre devis.</p></div>}
    <button className="btn block" disabled={busy}>{busy ? 'Enregistrement…' : feeQ.data && feeQ.data.fee > 0 ? 'Continuer vers le paiement des frais' : 'Envoyer la demande'}</button></form>);
}

const PURPOSE = { request_fee: 'Frais de demande', full: 'Paiement du devis' };
const openPdf = url => window.open(url, '_blank', 'noopener');

export function ServiceRequestDetail() {
  const { id } = useParams(); const { toast, refresh } = useApp();
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/service-requests/${id}`), [id]); const [busy, setBusy] = useState(false);
  if (loading) return <Loading />; if (error) return <div className="pad"><ErrorBox error={error} /></div>;
  const r = data.request;
  const pay = async () => {
    setBusy(true);
    try { const t = await api.post(`/api/pi/service-requests/${r.id}/intent`); await payWithPi(t); toast('Paiement confirmé'); reload(); refresh(); }
    catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const act = async (path, ok) => { try { await api.post(`/api/service-requests/${r.id}/${path}`); toast(ok); reload(); } catch (e) { toast(e.message, 'bad'); } };
  const paid = (r.payments || []).filter(p => p.status === 'succeeded');
  return (<div className="pad"><div className="row"><h1 style={{ margin: 0 }}>{r.number}</h1><Badge map={SERVICE_STATUS} k={r.status} /></div>
    <p><b>{r.service_name}</b> — {r.title}</p><p className="muted">{r.description}<br />{r.address}, {r.city} · {r.phone}</p>
    <ol className="steps" aria-label="Étapes">{[['Frais', ['awaiting_fee']], ['Devis', ['requested']], ['Décision', ['quoted']], ['Planification', ['paid', 'scheduled']], ['Travaux', ['in_progress', 'completed']]].map(([l, st]) => <li key={l} className={st.includes(r.status) ? 'on' : ''}>{l}</li>)}</ol>
    {r.status === 'awaiting_fee' && <div className="card quote"><h3>Frais de demande</h3><div className="big">{fcfa(r.request_fee)}</div>
      <p>Réglez ces frais pour transmettre votre demande à notre équipe. Le prix des travaux vous sera communiqué dans le devis.</p>
      <button className="btn block" disabled={busy} onClick={pay}>{busy ? 'Paiement en cours…' : `Payer ${fcfa(r.request_fee)} avec Pi`}</button>
      <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => act('cancel', 'Demande annulée')}>Annuler la demande</button></div>}
    {r.status === 'requested' && <div className="alert info">Demande transmise. Notre équipe prépare votre devis ; vous serez notifié dès qu'il est prêt.</div>}
    {r.status === 'quoted' && <div className="card quote"><h3>Votre devis</h3><div className="big">{fcfa(r.quote_amount)}</div><p style={{ whiteSpace: 'pre-wrap' }}>{r.quote_details}</p>
      {r.quote_valid_until && <p className="muted">Valable jusqu'au {dateFr(r.quote_valid_until)}</p>}
      <button className="btn ghost block" style={{ marginBottom: 8 }} onClick={() => openPdf(`/api/service-requests/${r.id}/quote.pdf`)}>Télécharger le devis (PDF)</button>
      <button className="btn block" disabled={busy} onClick={pay}>{busy ? 'Paiement en cours…' : `Accepter et payer ${fcfa(r.quote_amount)} avec Pi`}</button>
      <button className="btn danger block" style={{ marginTop: 8 }} onClick={() => { if (confirm('Refuser ce devis ? Les frais de demande ne sont pas remboursés.')) act('decline', 'Devis refusé'); }}>Refuser le devis</button>
      <p className="muted small">Le paiement s'ouvre dans Pi Browser. La demande passe en « Payé » uniquement après confirmation par le serveur.</p></div>}
    {r.status === 'declined' && <div className="alert warn">Devis refusé. Vous pouvez déposer une nouvelle demande à tout moment.</div>}
    {['paid', 'scheduled', 'in_progress', 'completed'].includes(r.status) && r.quote_amount > 0 && <button className="btn ghost block" style={{ marginBottom: 12 }} onClick={() => openPdf(`/api/service-requests/${r.id}/quote.pdf`)}>Devis (PDF)</button>}
    {r.status === 'paid' && <div className="alert info">Paiement reçu. L'équipe planifie votre intervention ; vous serez notifié de la date.</div>}
    {r.scheduled_for && <div className="card"><h3>Intervention planifiée</h3><p><b>{new Date(r.scheduled_for).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}</b></p>{r.schedule_note && <p>{r.schedule_note}</p>}</div>}
    {paid.length > 0 && <div className="card"><h3>Paiements et reçus</h3>{paid.map(p => <div className="oline" key={p.reference} style={{ marginBottom: 6 }}><div><b>{PURPOSE[p.purpose] || 'Paiement'}</b><small>{dateTimeFr(p.confirmed_at)}</small></div>
      <div className="right"><b>{fcfa(p.amount)}</b><button className="link" onClick={() => openPdf(`/api/payments/${p.reference}/receipt.pdf`)}>Reçu PDF</button></div></div>)}</div>}
    <div className="card"><h3>Suivi</h3><ol className="timeline">{data.request.events.map((e, i) => <li key={i}><b>{SERVICE_STATUS[e.status] ? SERVICE_STATUS[e.status][0] : e.status}</b><small>{dateTimeFr(e.created_at)}</small>{e.note && <p>{e.note}</p>}</li>)}</ol></div>
    {r.status === 'requested' && <button className="btn ghost block" onClick={() => act('cancel', 'Demande annulée')}>Annuler la demande</button>}
  </div>);
}
