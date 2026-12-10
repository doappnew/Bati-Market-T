import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, qs, fileToBase64 } from '../api';
import { useApp } from '../store';
import { Field, ErrorBox, Empty } from '../ui';

export default function QuoteRequest() {
  const { user, toast } = useApp(); const nav = useNavigate(); const [sp] = useSearchParams();
  const [f, setF] = useState({ project_title: '', project_description: '', site_address: '' });
  const [items, setItems] = useState([]); const [files, setFiles] = useState([]);
  const [q, setQ] = useState(''); const [sug, setSug] = useState([]); const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  useEffect(() => { const id = sp.get('produit'); if (id) api.get(`/api/products/${id}`).then(r => setItems([{ product_id: r.product.id, name: r.product.name, quantity: Number(sp.get('qte')) || 1 }])).catch(() => {}); }, [sp]);
  useEffect(() => { if (q.length < 2) { setSug([]); return; } const t = setTimeout(() => api.get('/api/search/suggest' + qs({ q })).then(r => setSug(r.products)).catch(() => {}), 200); return () => clearTimeout(t); }, [q]);
  if (user === undefined) return null;
  if (!user) return <div className="wrap section"><Empty title="Connectez-vous pour demander un devis" action={<Link className="btn" to="/connexion" state={{ from: '/devis' }}>Se connecter</Link>}>Vous suivrez votre demande et recevrez le devis PDF dans votre espace.</Empty></div>;
  const addProduct = p => { setItems(i => i.some(x => x.product_id === p.id) ? i : [...i, { product_id: p.id, name: p.name, quantity: 1 }]); setQ(''); setSug([]); };
  const setQty = (i, v) => setItems(items.map((x, k) => k === i ? { ...x, quantity: Math.max(1, Number(v) || 1) } : x));
  const pick = async e => {
    const list = [...e.target.files]; const out = [];
    for (const file of list) { if (file.size > 5 * 1024 * 1024) { toast(`« ${file.name} » dépasse 5 Mo`, 'bad'); continue; } out.push({ filename: file.name, mime: file.type, data: await fileToBase64(file) }); }
    setFiles(x => [...x, ...out].slice(0, 6)); e.target.value = '';
  };
  const submit = async e => {
    e.preventDefault(); setErr(null); if (!items.length) return setErr(new Error('Ajoutez au moins un matériau'));
    setBusy(true);
    try {
      const r = await api.post('/api/quotes', { ...f, project_description: f.project_description || undefined, site_address: f.site_address || undefined,
        items: items.map(i => i.product_id ? { product_id: i.product_id, quantity: i.quantity } : { description: i.name, quantity: i.quantity }), attachments: files });
      toast(`Demande ${r.quote.number} envoyée`); nav(`/compte/devis/${r.quote.id}`);
    } catch (er) { setErr(er); } finally { setBusy(false); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 860 }}>
      <h1 style={{ fontSize: '2.6rem' }}>Demande de devis</h1>
      <p className="muted">Listez vos matériaux et décrivez votre projet. Nous chiffrons les quantités, le transport et les remises, puis vous recevez un devis PDF valable plusieurs jours.</p>
      <form onSubmit={submit}>
        <div className="card"><h3>Votre projet</h3><ErrorBox error={err} />
          <Field label="Intitulé du projet"><input required minLength="3" maxLength="150" value={f.project_title} onChange={e => setF({ ...f, project_title: e.target.value })} placeholder="Ex. Villa R+1 à Abomey-Calavi" /></Field>
          <Field label="Description"><textarea rows="3" maxLength="3000" value={f.project_description} onChange={e => setF({ ...f, project_description: e.target.value })} placeholder="Étape des travaux, délais, contraintes d'accès au chantier…" /></Field>
          <Field label="Adresse du chantier"><input maxLength="300" value={f.site_address} onChange={e => setF({ ...f, site_address: e.target.value })} /></Field></div>
        <div className="card"><h3>Matériaux</h3>
          <div style={{ position: 'relative' }}><Field label="Rechercher un produit du catalogue"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Ciment, fer 10, carrelage…" /></Field>
            {sug.length > 0 && <div className="suggest" style={{ top: 72 }}>{sug.map(p => <a href="#ajout" key={p.id} onClick={e => { e.preventDefault(); addProduct(p); }}><img src={p.image} alt="" />{p.name}</a>)}</div>}</div>
          <div className="row" style={{ flexWrap: 'nowrap', marginBottom: 12 }}><input placeholder="Autre matériau (hors catalogue)" value={custom} onChange={e => setCustom(e.target.value)} />
            <button type="button" className="btn ghost small" disabled={custom.trim().length < 2} onClick={() => { setItems([...items, { name: custom.trim(), quantity: 1 }]); setCustom(''); }}>Ajouter</button></div>
          {items.length === 0 ? <p className="muted">Aucun matériau pour l'instant.</p> : <div className="table-wrap"><table className="t"><tbody>{items.map((it, i) => <tr key={i}><td>{it.name}{!it.product_id && <small className="muted"> (hors catalogue)</small>}</td>
            <td style={{ width: 120 }}><input aria-label={`Quantité ${it.name}`} inputMode="numeric" value={it.quantity} onChange={e => setQty(i, e.target.value)} /></td><td><button type="button" className="link" onClick={() => setItems(items.filter((_, k) => k !== i))}>Retirer</button></td></tr>)}</tbody></table></div>}</div>
        <div className="card"><h3>Photos, plans et documents</h3><input type="file" multiple accept="image/jpeg,image/png,application/pdf" onChange={pick} />
          <small className="muted">JPG, PNG ou PDF, 5 Mo maximum chacun, 6 fichiers au plus.</small>
          {files.map((fl, i) => <div key={i} className="row" style={{ marginTop: 8 }}>{fl.filename}<button type="button" className="link" onClick={() => setFiles(files.filter((_, k) => k !== i))}>Retirer</button></div>)}</div>
        <div className="spacer" /><button className="btn" disabled={busy}>{busy ? 'Envoi…' : 'Envoyer la demande'}</button>
      </form>
    </div>
  );
}
