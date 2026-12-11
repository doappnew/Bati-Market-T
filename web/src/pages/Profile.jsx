import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { api } from '../api';
import { useApp } from '../store';
import { piLogin } from '../pi';
import { Login } from './Auth';
import { Loading } from '../ui';

export function PiButton({ label = 'Continuer avec Pi' }) {
  const { refresh, toast } = useApp(); const nav = useNavigate(); const loc = useLocation(); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await piLogin(); await refresh(); toast(`Connecté : ${r.user.pi_username || r.user.full_name}`); if (loc.state && loc.state.from) nav(loc.state.from, { replace: true }); }
    catch (e) { toast(e.message || 'Connexion Pi impossible', 'bad'); } finally { setBusy(false); }
  };
  return <button className="btn pi block" disabled={busy} onClick={go}>{busy ? 'Connexion…' : <><span className="pisym">π</span> {label}</>}</button>;
}

export default function Profile() {
  const { user, setUser, refresh, toast, isStaff, unread } = useApp(); const nav = useNavigate();
  if (user === undefined) return <Loading />;
  if (!user) return (<div className="pad"><h1>Profil</h1>
    <p className="muted">Connectez-vous avec votre compte Pi pour commander et payer en π. Le paiement fonctionne dans Pi Browser.</p>
    <PiButton /><div className="or"><span>ou avec un e-mail</span></div><Login embedded /></div>);
  const out = async () => { await api.post('/api/auth/logout'); setUser(null); await refresh(); toast('Vous êtes déconnecté'); nav('/'); };
  return (<div className="pad"><div className="who"><div className="avatar">{(user.full_name || '?')[0].toUpperCase()}</div><div><b>{user.full_name}</b><small>{user.pi_username ? `π ${user.pi_username}` : user.email}</small></div></div>
    {!user.pi_linked && <div className="card"><h3>Payer en π</h3><p>Liez votre compte Pi pour payer vos commandes et devis.</p><PiButton label="Lier mon compte Pi" /></div>}
    <nav className="menu">
      {isStaff && <Link to="/admin">Espace administrateur</Link>}
      <Link to="/compte">Mon compte{unread > 0 && <span className="count">{unread}</span>}</Link>
      <Link to="/commandes">Commandes et services</Link><Link to="/compte/adresses">Adresses de livraison</Link>
      <Link to="/compte/notifications">Notifications</Link><Link to="/panier">Panier</Link><Link to="/suivi">Suivre une livraison</Link>
    </nav>
    <button className="btn ghost block" onClick={out}>Se déconnecter</button></div>);
}
