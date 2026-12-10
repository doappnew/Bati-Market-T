import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad, Loading, ErrorBox, ProductCard, fcfa, UNIT, Stars } from '../ui';
import { useApp } from '../store';

function Row({ title, to, items }) {
  if (!items || !items.length) return null;
  return (
    <section className="section"><div className="wrap">
      <div className="section-head"><h2>{title}</h2>{to && <Link to={to} className="btn ghost small">Voir tout</Link>}</div>
      <div className="grid">{items.slice(0, 8).map(p => <ProductCard key={p.id} p={p} />)}</div>
    </div></section>
  );
}

export default function Home() {
  const { user } = useApp();
  const { data, loading, error } = useLoad(() => api.get('/api/home'));
  if (loading) return <Loading />;
  if (error) return <div className="wrap section"><ErrorBox error={error} /></div>;
  const slip = data.popular.slice(0, 5);
  const promoText = p => p.kind === 'percent' ? `-${p.value} %` : `-${new Intl.NumberFormat('fr-FR').format(p.value)} FCFA`;
  return (<>
    <section className="hero"><div className="wrap">
      <div>
        <h1>Du ciment au chantier, <span>livré à votre porte.</span></h1>
        <p>Commandez matériaux, quincaillerie et outillage en ligne. Payez par Mobile Money ou carte, suivez la livraison jusqu'à votre chantier.</p>
        <div className="cta"><Link to="/produits" className="btn">Voir le catalogue</Link><Link to="/devis" className="btn ghost">Demander un devis</Link></div>
        <div className="hero-facts"><span><b>{data.categories.length}</b>rayons</span><span><b>MoMo</b>MTN, Moov, Celtiis</span><span><b>Chantier</b>livraison sur site</span></div>
      </div>
      <aside className="slip" aria-label="Produits les plus demandés">
        <h2>Les plus demandés</h2>
        <div className="sub"><span>Prix unitaires TTC</span><span>FCFA</span></div>
        <ul>{slip.map(p => (
          <li key={p.id}><Link to={`/produit/${p.slug}`}>{p.name}<small>{p.brand_name} · par {UNIT[p.unit]}</small></Link>
            <b>{new Intl.NumberFormat('fr-FR').format(p.price)}</b></li>))}</ul>
        <div className="tot"><span>Besoin de plus grandes quantités ?</span><Link to="/devis">Devis gratuit</Link></div>
      </aside>
    </div></section>

    <section className="section"><div className="wrap">
      <div className="section-head"><h2>Tous les rayons du bâtiment</h2></div>
      <div className="cats">{data.categories.map(c => <Link key={c.id} to={`/categorie/${c.slug}`} className="cat"><img src={c.image_url} alt="" loading="lazy" /><span>{c.name}</span></Link>)}</div>
    </div></section>

    {data.promotions.length > 0 && <section className="section alt"><div className="wrap">
      <div className="section-head"><h2>Codes promo en cours</h2></div>
      <div className="promo-strip">{data.promotions.map(p => (
        <div key={p.code} className="promo-card"><b>{p.code}</b><div>{p.label}</div><small className="muted">{promoText(p)}{p.min_order > 0 && ` · dès ${fcfa(p.min_order)}`}. À saisir au panier.</small></div>))}</div>
    </div></section>}

    <Row title="Produits populaires" to="/produits?featured=1" items={data.popular} />
    {data.promo_products.length > 0 && <div className="section alt" style={{ padding: 0 }}><Row title="Promotions" to="/produits?promo=1" items={data.promo_products} /></div>}
    <Row title="Meilleures ventes" to="/produits?sort=popular" items={data.best_sellers} />
    <Row title="Nouveautés" to="/produits?sort=newest" items={data.new_arrivals} />
    {user && <Row title="Recommandés pour vous" items={data.recommended} />}

    <section className="section"><div className="wrap"><div className="pro-band">
      <div><h2>Professionnels du bâtiment : tarifs dédiés</h2>
        <p>Entreprises, artisans et promoteurs : prix professionnels et prix de gros, devis chiffrés en PDF, acomptes, commandes récurrentes et factures pour votre comptabilité.</p>
        <div className="row"><Link to="/inscription?type=pro" className="btn">Ouvrir un compte pro</Link><Link to="/devis" className="btn ghost" style={{ color: '#fff', boxShadow: 'inset 0 0 0 1.5px rgba(255,255,255,.6)' }}>Demander un devis</Link></div></div>
      <ul style={{ margin: 0, paddingLeft: 18, color: '#e6ecf8' }}><li>Prix de gros dès les seuils de quantité</li><li>Plusieurs chantiers, plusieurs adresses</li><li>Acompte puis solde avant expédition</li><li>Historique et factures téléchargeables</li></ul>
    </div></div></section>

    <section className="section alt"><div className="wrap">
      <div className="section-head"><h2>Pourquoi commander sur BATI MARKET</h2></div>
      <div className="why">
        <div><h3>Livré sur chantier</h3><p>Moto, tricycle, camionnette ou camion selon la charge. Code de confirmation remis à la réception.</p></div>
        <div><h3>Stock réel</h3><p>Seuls les produits disponibles sont vendus. Votre commande réserve le stock dès la validation.</p></div>
        <div><h3>Paiement sécurisé</h3><p>Mobile Money et cartes via des prestataires agréés. Chaque paiement est confirmé côté serveur.</p></div>
        <div><h3>Factures et reçus</h3><p>Facture PDF dès le premier paiement, reçu pour chaque versement, historique complet.</p></div>
      </div>
    </div></section>

    {data.brands.length > 0 && <section className="section"><div className="wrap">
      <div className="section-head"><h2>Marques partenaires</h2></div>
      <div className="brands">{data.brands.map(b => <Link key={b.slug} to={`/produits?brand=${b.slug}`}>{b.name}</Link>)}</div>
    </div></section>}

    {data.reviews.length > 0 && <section className="section alt"><div className="wrap">
      <div className="section-head"><h2>Avis de nos clients</h2></div>
      <div className="reviews">{data.reviews.slice(0, 3).map((r, i) => <div className="review" key={i}><Stars value={r.rating} /><p>{r.comment}</p><small className="muted">{r.author} · {r.product}</small></div>)}</div>
    </div></section>}
  </>);
}
