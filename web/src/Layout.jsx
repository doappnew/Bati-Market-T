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
      <input id="q" value={q} onChange={e => setQ(e.target.value)} placeholder="Ciment, fer à béton, perceuse, référence…" autoComplete="off" />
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

export default function Layout() {
  const { user, cartCount, unread, setUser, refresh, toast } = useApp();
  const { data } = useLoad(() => api.get('/api/categories'));
  const loc = useLocation(); const nav = useNavigate();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const logout = async () => { await api.post('/api/auth/logout'); setUser(null); await refresh(); toast('Vous êtes déconnecté'); nav('/'); };
  const staff = user && ['admin', 'manager', 'driver'].includes(user.role);
  return (
    <div className="shell">
      <div className="topbar"><div className="wrap"><span>Livraison sur chantier à Cotonou, Calavi, Porto-Novo et dans tout le Bénin</span><span className="hide-m">Paiement Mobile Money et cartes bancaires · <Link to="/suivi">Suivre une livraison</Link></span></div></div>
      <header className="header"><div className="wrap">
        <Link to="/" aria-label="BATI MARKET, accueil"><Logo /></Link>
        <SearchBox />
        <nav className="hnav" aria-label="Compte et panier">
          <Link to="/devis">Devis</Link>
          {user ? (<>
            {staff && <Link to="/admin">Administration</Link>}
            <Link to="/compte">Mon compte{unread > 0 && <span className="count">{unread}</span>}</Link>
            <button className="hl" onClick={logout}>Quitter</button>
          </>) : <Link to="/connexion">Connexion</Link>}
          <Link to="/panier" aria-label={`Panier, ${cartCount} article(s)`}>Panier{cartCount > 0 && <span className="count">{cartCount}</span>}</Link>
        </nav>
      </div></header>
      <div className="catnav"><div className="wrap">
        <NavLink to="/produits" end>Tous les produits</NavLink>
        {(data ? data.categories : []).map(c => <NavLink key={c.id} to={`/categorie/${c.slug}`}>{c.name}</NavLink>)}
      </div></div>
      <main className="page"><Outlet /></main>
      <footer className="footer"><div className="wrap">
        <div className="cols">
          <div><Logo light /><p style={{ color: '#cfd9ee', marginTop: 12 }}>Matériaux de construction, quincaillerie et outillage, livrés sur vos chantiers au Bénin.</p></div>
          <div><h4>Acheter</h4><Link to="/produits">Catalogue</Link><Link to="/devis">Demander un devis</Link><Link to="/inscription?type=pro">Compte professionnel</Link><Link to="/suivi">Suivre une livraison</Link></div>
          <div><h4>Mon espace</h4><Link to="/compte">Mes commandes</Link><Link to="/compte/devis">Mes devis</Link><Link to="/compte/adresses">Mes adresses</Link><Link to="/compte/reclamations">Réclamation</Link></div>
          <div><h4>Contact</h4><span>Cotonou, Bénin</span><span style={{ display: 'block' }}>contact@batimarket.bj</span></div>
        </div>
        <div className="legal">© {new Date().getFullYear()} BATI MARKET. Prix en francs CFA (FCFA), taxes incluses.</div>
      </div></footer>
    </div>
  );
}
