import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useLoad, Loading, ErrorBox, ProductCard, Empty, Pagination } from '../ui';

export default function Catalog() {
  const { slug } = useParams();
  const [sp, setSp] = useSearchParams();
  const [open, setOpen] = useState(false);
  const f = { q: sp.get('q') || '', brand: sp.get('brand') || '', min_price: sp.get('min_price') || '', max_price: sp.get('max_price') || '',
    in_stock: sp.get('in_stock') || '', sort: sp.get('sort') || (sp.get('q') ? 'relevance' : 'popular'), page: Number(sp.get('page') || 1),
    featured: sp.get('featured') || '', promo: sp.get('promo') || '' };
  const cats = useLoad(() => api.get('/api/categories'));
  const brands = useLoad(() => api.get('/api/brands'));
  const key = JSON.stringify([f, slug]);
  const { data, loading, error } = useLoad(() => api.get('/api/products' + qs({ ...f, category: slug, limit: 24 })), [key]);
  const set = (patch) => { const n = new URLSearchParams(sp); Object.entries({ page: 1, ...patch }).forEach(([k, v]) => v === '' || v == null ? n.delete(k) : n.set(k, v)); setSp(n); };
  const selBrands = f.brand ? f.brand.split(',') : [];
  const toggleBrand = b => set({ brand: (selBrands.includes(b) ? selBrands.filter(x => x !== b) : [...selBrands, b]).join(',') });
  const current = cats.data && cats.data.categories.flatMap(c => [c, ...c.children]).find(c => c.slug === slug);
  const title = current ? current.name : f.q ? `Résultats pour « ${f.q} »` : f.featured ? 'Produits populaires' : f.promo ? 'Promotions' : 'Tous les produits';
  return (
    <div className="wrap">
      <div className="crumbs"><Link to="/">Accueil</Link> / <Link to="/produits">Produits</Link>{current && <> / {current.name}</>}</div>
      <h1 style={{ fontSize: '2.6rem' }}>{title}</h1>
      <div className="catalog">
        <aside className={`filters ${open ? 'open' : ''}`} aria-label="Filtres">
          <div className="row" style={{ justifyContent: 'space-between' }}><strong>Filtres</strong><button className="link filter-toggle" onClick={() => setOpen(false)}>Fermer</button></div>
          <fieldset><legend>Catégories</legend>
            {cats.data && cats.data.categories.map(c => (<div key={c.id}>
              <Link to={`/categorie/${c.slug}`} className="chk" style={{ display: 'block', padding: '4px 0', fontWeight: slug === c.slug ? 700 : 400 }} onClick={() => setOpen(false)}>{c.name} <small className="muted">({c.product_count})</small></Link>
              {(slug === c.slug || c.children.some(k => k.slug === slug)) && c.children.map(k => <Link key={k.id} to={`/categorie/${k.slug}`} className="sub" style={{ display: 'block', padding: '2px 0 2px 14px', fontSize: '.9rem', fontWeight: slug === k.slug ? 700 : 400 }} onClick={() => setOpen(false)}>{k.name}</Link>)}
            </div>))}
          </fieldset>
          <fieldset><legend>Prix (milli-π)</legend>
            <div className="row" style={{ flexWrap: 'nowrap' }}><input aria-label="Prix minimum" inputMode="numeric" placeholder="Min" defaultValue={f.min_price} onBlur={e => set({ min_price: e.target.value.replace(/\D/g, '') })} /><input aria-label="Prix maximum" inputMode="numeric" placeholder="Max" defaultValue={f.max_price} onBlur={e => set({ max_price: e.target.value.replace(/\D/g, '') })} /></div>
          </fieldset>
          <fieldset><legend>Disponibilité</legend><label className="chk"><input type="checkbox" checked={!!f.in_stock} onChange={e => set({ in_stock: e.target.checked ? '1' : '' })} /> En stock uniquement</label></fieldset>
          <fieldset><legend>Marque</legend>
            {brands.data && brands.data.brands.filter(b => b.product_count > 0).map(b => <label className="chk" key={b.id}><input type="checkbox" checked={selBrands.includes(b.slug)} onChange={() => toggleBrand(b.slug)} /> {b.name}</label>)}
          </fieldset>
          <button className="btn ghost small" onClick={() => { setSp(f.q ? { q: f.q } : {}); setOpen(false); }}>Réinitialiser</button>
          <button className="btn filter-toggle" onClick={() => setOpen(false)}>Voir les résultats</button>
        </aside>
        <section>
          <div className="toolbar">
            <span className="muted">{data ? `${data.total} produit${data.total > 1 ? 's' : ''}` : ''}</span>
            <div className="row"><button className="btn ghost small filter-toggle" onClick={() => setOpen(true)}>Filtres</button>
              <label className="row"><span className="sr">Trier par</span><select value={f.sort} onChange={e => set({ sort: e.target.value })} style={{ width: 'auto' }}>
                {f.q && <option value="relevance">Pertinence</option>}<option value="popular">Popularité</option><option value="price_asc">Prix croissant</option><option value="price_desc">Prix décroissant</option><option value="newest">Nouveautés</option></select></label></div>
          </div>
          <ErrorBox error={error} />
          {loading ? <Loading /> : data && data.products.length === 0
            ? <Empty title="Aucun produit trouvé" action={<Link className="btn" to="/devis">Demander un devis</Link>}>Modifiez vos filtres ou décrivez votre besoin : nous cherchons le produit pour vous.</Empty>
            : data && <><div className="grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>{data.products.map(p => <ProductCard key={p.id} p={p} />)}</div><Pagination page={data.page} pages={data.pages} onChange={p => set({ page: p })} /></>}
        </section>
      </div>
    </div>
  );
}
