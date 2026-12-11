import { useEffect, useState } from 'react';

// Écran d'ouverture : une seule fois par session, bref, ignorable.
export default function Splash() {
  const [phase, setPhase] = useState(() => { try { return sessionStorage.getItem('bm_splash') ? 'off' : 'in'; } catch { return 'off'; } });
  useEffect(() => {
    if (phase === 'off') return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t1 = setTimeout(() => setPhase('out'), reduce ? 600 : 1800);
    const t2 = setTimeout(() => { setPhase('off'); try { sessionStorage.setItem('bm_splash', '1'); } catch { /* ignoré */ } }, reduce ? 800 : 2300);
    return () => { clearTimeout(t1); clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (phase === 'off') return null;
  const skip = () => { setPhase('off'); try { sessionStorage.setItem('bm_splash', '1'); } catch { /* ignoré */ } };
  return (
    <div className={`splash ${phase}`} onClick={skip} role="presentation">
      <div className="splash-card"><img src="/logo.png" alt="BATI MARKET — Tout pour construire. Au même endroit." width="800" height="551" /></div>
      <div className="splash-stripe" />
      <p className="splash-pay">Paiements en <b>π</b> · Livraison en Côte d'Ivoire</p>
    </div>
  );
}
