import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from './store';
import { api, qs } from './api';
import { Logo, useLoad, fcfa } from './ui';

function SearchBox() {
  const nav = useNavigate(); const [q, setQ] = useState(''); const [s, setS] = useState(null); const box = useRef();
  useEffect(() => {
    if (q.trim().length < 2) { setS(null); return; }
    const t = setTimeout(() => api.get('/api/search/suggest' + qs({ q })).then(setS).catch(() => setS(null)), 220);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => { const h = e => { if (box.current && !box.current.contains(e.target)) setS(null); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const go = e => { e.preventDefault(); setS(null); nav('/produits' + qs({ q })); };
  const empty = s && !s.products.length && !s.categories.length && !s.brands.length;
  return (
    <form className="search" role="search" onSubmit={go} ref={box}>
      <label className="sr" htmlFor="q">Rechercher un produit</label>
      <input id="q" value={q} onChange={e => setQ(e.target.value)} placeholder="Rechercher un produit" autoComplete="off" />
      <button aria-label="Lancer la recherche">⌕</button>
      {s && (
        <div className="suggest">
          {s.categories.length > 0 && <div className="grp">Catégories</div>}
          {s.categories.map(c => <Link key={c.slug} to={`/categorie/${c.slug}`} onClick={() => setS(null)}>{c.name}</Link>)}
          {s.brands.length > 0 && <div className="grp">Marques</div>}
          {s.brands.map(b => <Link key={b.slug} to={`/produits?brand=${b.slug}`} onClick={() => setS(null)}>{b.name}</Link>)}
          {s.products.length > 0 && <div className="grp">Produits</div>}
          {s.products.map(p => <Link key={p.id} to={`/produit/${p.slug}`} onClick={() => setS(null)}><img src={p.image} alt="" />{p.name}<b style={{ marginLeft: 'auto' }}>{fcfa(p.price)}</b></Link>)}
          {empty && <div className="grp" style={{ paddingBottom: 10 }}>Aucun résultat. <Link to="/devis" onClick={() => setS(null)} style={{ display: 'inline', padding: 0 }}>Demandez un devis</Link></div>}
        </div>
      )}
    </form>
  );
}

const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const TABS = [
  ['/', 'Accueil', 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10'],
  ['/produits', 'Boutique', 'M4 7h16l-1.500 12H5.500zM9 7a3 3 0 016 0'],
  ['/services', 'Services', 'M14.500 6.500a4 4 0 00-5 5L3 18l3 3 6.500-6.500a4 4 0 005-5l-2.500 2.500-2-2z'],
  ['/commandes', 'Commandes', 'M7 3h10v18l-2-1.500L13 21l-1-1.500L11 21l-2-1.500L7 21zM10 8h4M10 12h4'],
  ['/profil', 'Profil', 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0'],
];

export default function Layout() {
  const { cartCount, unread } = useApp();
  const loc = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const active = p => p === '/' ? loc.pathname === '/' : loc.pathname === p || loc.pathname.startsWith(p + '/')
    || (p === '/produits' && /^\/(categorie|produit|panier)/.test(loc.pathname))
    || (p === '/commandes' && /^\/(compte\/commandes|suivi)/.test(loc.pathname))
    || (p === '/profil' && /^\/compte(?!\/commandes)/.test(loc.pathname));
  return (
    <div className="app">
      <header className="appbar">
        <Link to="/" aria-label="BATI MARKET, accueil"><Logo light /></Link>
        <Link to="/panier" className="cartbtn" aria-label={`Panier, ${cartCount} article(s)`}><Icon d="M3 4h2l2 12h11l2-8H6M9 20a1 1 0 100-2 1 1 0 000 2zM17 20a1 1 0 100-2 1 1 0 000 2z" />{cartCount > 0 && <span className="count">{cartCount}</span>}</Link>
      </header>
      <div className="searchrow"><SearchBox /></div>
      <main className="page"><Outlet /></main>
      <nav className="tabbar" aria-label="Navigation principale">
        {TABS.map(([to, label, d]) => (
          <Link key={to} to={to} className={active(to) ? 'on' : ''} aria-current={active(to) ? 'page' : undefined}><Icon d={d} /><span>{label}</span>{to === '/profil' && unread > 0 && <i className="dot" />}</Link>))}
      </nav>
    </div>
  );
}
