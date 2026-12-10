import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useApp } from '../store';
import { useLoad, Loading, ErrorBox, fcfa, UNIT, Stars, ProductCard, dateFr } from '../ui';

export default function Product() {
  const { slug } = useParams(); const nav = useNavigate();
  const { user, setCartCount, toast, isPro } = useApp();
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/products/${slug}`), [slug]);
  const [img, setImg] = useState(0); const [qty, setQty] = useState(null); const [tab, setTab] = useState('desc'); const [busy, setBusy] = useState(false);
  if (loading) return <Loading />;
  if (error) return <div className="wrap section"><ErrorBox error={error} /></div>;
  const { product: p, similar, reviews } = data;
  const q = qty ?? p.min_qty;
  // Même règle que le serveur (le serveur recalcule toujours le prix réel)
  let unit = p.price, kind = 'Prix public';
  if (isPro && p.pro_price != null && p.pro_price < unit) { unit = p.pro_price; kind = 'Prix professionnel'; }
  if (p.wholesale_price != null && q >= p.wholesale_min_qty && p.wholesale_price < unit) { unit = p.wholesale_price; kind = 'Prix de gros'; }
  p.tiers.forEach(t => { if (q >= t.min_qty && t.price < unit) { unit = t.price; kind = 'Prix dégressif'; } });
  const add = async go => {
    if (!user) { nav('/connexion', { state: { from: `/produit/${p.slug}` } }); return; }
    setBusy(true);
    try { const r = await api.put('/api/cart/items', { product_id: p.id, quantity: q }); setCartCount(r.items.reduce((s, i) => s + i.quantity, 0)); toast('Ajouté au panier'); if (go) nav('/panier'); }
    catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const fav = async () => { if (!user) return nav('/connexion'); await (p.is_favorite ? api.del(`/api/favorites/${p.id}`) : api.put(`/api/favorites/${p.id}`)); reload(); };
  const images = p.images.length ? p.images : [{ url: p.image }];
  return (
    <div className="wrap">
      <div className="crumbs"><Link to="/">Accueil</Link> / <Link to={`/categorie/${p.category_slug}`}>{p.category_name}</Link> / {p.name}</div>
      <div className="pdp">
        <div className="gallery"><div className="main"><img src={images[img].url} alt={p.name} width="640" height="480" /></div>
          {images.length > 1 && <div className="thumbs">{images.map((im, i) => <button key={i} className={i === img ? 'on' : ''} onClick={() => setImg(i)} aria-label={`Image ${i + 1}`}><img src={im.url} alt="" /></button>)}</div>}</div>
        <div>
          <small className="muted">{p.brand_name} · Réf. {p.sku}</small>
          <h1 style={{ fontSize: '2.4rem' }}>{p.name}</h1>
          <Stars value={p.rating_avg} count={p.rating_count} />
          <div className="buybox" style={{ marginTop: 14 }}>
            <div className="bigprice">{fcfa(unit)} <small>/ {UNIT[p.unit]} · {kind}</small></div>
            {p.old_price > p.price && <div className="muted">Ancien prix : <s>{fcfa(p.old_price)}</s></div>}
            {(p.tiers.length > 0 || p.wholesale_price != null || p.pro_price != null) && <table className="tiers"><thead><tr><th>Quantité</th><th>Prix unitaire</th></tr></thead><tbody>
              <tr><td>1 et +</td><td>{fcfa(p.price)}</td></tr>
              {p.tiers.map(t => <tr key={t.min_qty}><td>{t.min_qty} et +</td><td>{fcfa(t.price)}</td></tr>)}
              {p.wholesale_price != null && <tr><td>{p.wholesale_min_qty} et + (gros)</td><td>{fcfa(p.wholesale_price)}</td></tr>}
              {p.pro_price != null && <tr><td>Compte professionnel</td><td>{fcfa(p.pro_price)}</td></tr>}</tbody></table>}
            {!p.quote_only ? <>
              <p className={`stock ${!p.in_stock ? 'out' : p.low_stock ? 'low' : 'ok'}`}>{!p.in_stock ? 'Rupture de stock' : p.low_stock ? `Plus que ${p.stock} en stock` : 'En stock'}{p.min_qty > 1 && ` · minimum ${p.min_qty} ${UNIT[p.unit]}`}</p>
              <div className="row"><div className="qty"><button aria-label="Moins" onClick={() => setQty(Math.max(p.min_qty, q - 1))}>−</button>
                <input aria-label="Quantité" inputMode="numeric" value={q} onChange={e => setQty(Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1))} /><button aria-label="Plus" onClick={() => setQty(q + 1)}>+</button></div>
                <strong>Total : {fcfa(unit * q)}</strong></div>
              <div className="row" style={{ marginTop: 14 }}><button className="btn grow" disabled={busy || !p.in_stock || q < p.min_qty || q > p.stock} onClick={() => add(false)}>Ajouter au panier</button>
                <button className="btn blue grow" disabled={busy || !p.in_stock || q < p.min_qty || q > p.stock} onClick={() => add(true)}>Commander</button></div>
              {q > p.stock && p.in_stock && <p className="alert warn" style={{ marginTop: 10 }}>Quantité supérieure au stock ({p.stock}). <Link to={`/devis?produit=${p.id}&qte=${q}`}>Demandez un devis</Link> pour un approvisionnement.</p>}
            </> : <p className="alert info">Ce produit est vendu sur devis.</p>}
            <div className="row" style={{ marginTop: 12 }}><Link className="btn ghost small" to={`/devis?produit=${p.id}&qte=${q}`}>Demander un devis</Link>
              <button className="btn ghost small" onClick={fav}>{p.is_favorite ? '♥ Dans vos favoris' : '♡ Ajouter aux favoris'}</button></div>
          </div>
          <p className="muted" style={{ marginTop: 12 }}>Livraison à domicile ou sur chantier : les frais sont calculés au panier selon votre zone et le poids.{p.weight_kg ? ` Poids unitaire : ${p.weight_kg} kg.` : ''}</p>
        </div>
      </div>
      <div className="tabs" role="tablist">{[['desc', 'Description'], ['specs', 'Caractéristiques'], ['avis', `Avis (${reviews.length})`]].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'desc' && <><p>{p.description}</p>{p.warranty && <p><strong>Garantie :</strong> {p.warranty}</p>}{p.dimensions && <p><strong>Dimensions :</strong> {p.dimensions}</p>}</>}
      {tab === 'specs' && <table className="specs"><tbody>{Object.entries(p.specs || {}).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}{p.weight_kg && <tr><th>Poids</th><td>{p.weight_kg} kg</td></tr>}</tbody></table>}
      {tab === 'avis' && (reviews.length ? reviews.map((r, i) => <div className="card" key={i}><Stars value={r.rating} /> <small className="muted">{r.author} · {dateFr(r.created_at)}</small><p>{r.comment}</p></div>) : <p className="muted">Pas encore d'avis. Les clients livrés peuvent noter ce produit depuis leur compte.</p>)}
      {similar.length > 0 && <section className="section"><h2>Produits similaires</h2><div className="grid">{similar.map(s => <ProductCard key={s.id} p={s} />)}</div></section>}
    </div>
  );
}
