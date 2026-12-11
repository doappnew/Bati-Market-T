import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad, Loading, ErrorBox, ProductCard } from '../ui';

const SLIDES = [
  { img: '/img/produits/ciment.jpg', title: 'Ciment et gros œuvre', text: 'Ciment, fer à béton, agglos : livrés sur votre chantier.', to: '/produits' },
  { img: '/img/produits/outillage.jpg', title: 'Outillage professionnel', text: 'Perceuses, visseuses et accessoires.', to: '/produits' },
  { img: '/img/produits/peinture.jpg', title: 'Peinture et finitions', text: 'Du seau de 4 L au chantier complet.', to: '/produits' },
  { img: '/img/produits/tole-toiture.jpg', title: 'Services de construction', text: 'Demandez un devis, payez en π, nous planifions les travaux.', to: '/services' },
];

function Carousel() {
  const [i, setI] = useState(0); const hold = useRef(false); const x0 = useRef(null);
  useEffect(() => {
    const t = setInterval(() => { if (!hold.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) setI(n => (n + 1) % SLIDES.length); }, 4500);
    return () => clearInterval(t);
  }, []);
  const go = d => setI(n => (n + d + SLIDES.length) % SLIDES.length);
  return (
    <section className="carousel" aria-roledescription="carrousel" aria-label="À la une"
      onPointerEnter={() => { hold.current = true; }} onPointerLeave={() => { hold.current = false; }}
      onTouchStart={e => { x0.current = e.touches[0].clientX; }} onTouchEnd={e => { if (x0.current != null) { const dx = e.changedTouches[0].clientX - x0.current; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); x0.current = null; } }}>
      <div className="track" style={{ transform: `translateX(-${i * 100}%)` }}>
        {SLIDES.map((s, k) => (
          <Link to={s.to} className="slide" key={s.title} aria-hidden={k !== i} tabIndex={k === i ? 0 : -1}>
            <img src={s.img} alt="" loading={k ? 'lazy' : 'eager'} />
            <div className="cap"><h2>{s.title}</h2><p>{s.text}</p></div>
          </Link>))}
      </div>
      <div className="dots">{SLIDES.map((s, k) => <button key={k} className={k === i ? 'on' : ''} aria-label={`Diapositive ${k + 1}`} onClick={() => setI(k)} />)}</div>
    </section>
  );
}

const Row = ({ title, to, items }) => !items || !items.length ? null : (
  <section className="block"><div className="section-head"><h2>{title}</h2>{to && <Link to={to} className="more">Tout voir</Link>}</div>
    <div className="hscroll">{items.slice(0, 10).map(p => <div className="hitem" key={p.id}><ProductCard p={p} /></div>)}</div></section>
);

export default function Home() {
  const { data, loading, error } = useLoad(() => api.get('/api/home'));
  const svc = useLoad(() => api.get('/api/services'));
  return (<>
    <div className="brand"><img src="/logo.png" alt="BATI MARKET — Tout pour construire. Au même endroit." width="800" height="551" /></div>
    <Carousel />
    <div className="quick">
      <Link to="/produits"><img src="/img/produits/quincaillerie.jpg" alt="" />Boutique</Link>
      <Link to="/services"><img src="/img/produits/briques-parpaings.jpg" alt="" />Services</Link>
      <Link to="/commandes"><img src="/img/produits/brouette.jpg" alt="" />Suivi</Link>
    </div>
    {loading ? <Loading /> : error ? <ErrorBox error={error} /> : <>
      <Row title="Produits populaires" to="/produits?featured=1" items={data.popular} />
      <Row title="Nouveautés" to="/produits?sort=newest" items={data.new_arrivals} />
      <Row title="Offres du jour" to="/produits?promo=1" items={data.promo_products} />
    </>}
    {svc.data && svc.data.services.length > 0 && <section className="block"><div className="section-head"><h2>Services de construction</h2><Link to="/services" className="more">Tout voir</Link></div>
      <div className="hscroll">{svc.data.services.slice(0, 8).map(s => <Link to={`/services/nouveau?service=${s.id}`} className="scard" key={s.id}><img src={s.image_url} alt="" loading="lazy" /><b>{s.name}</b><small>Demander un devis</small></Link>)}</div></section>}
    <p className="foot-note">Paiements en π (Pi Network). Livraison en Côte d'Ivoire.</p>
  </>);
}
