import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useApp } from '../store';
import { Field, ErrorBox } from '../ui';

function useAfter() { const loc = useLocation(); const nav = useNavigate(); return u => nav((loc.state && loc.state.from) || (['admin', 'manager', 'driver'].includes(u.role) ? '/admin' : '/'), { replace: true }); }

export function Login({ embedded } = {}) {
  const { refresh, toast } = useApp(); const after = useAfter();
  const [f, setF] = useState({ email: '', password: '' }); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const submit = async e => { e.preventDefault(); setBusy(true); setErr(null); try { const r = await api.post('/api/auth/login', f); await refresh(); toast(`Bienvenue ${r.user.full_name.split(' ')[0]}`); after(r.user); } catch (er) { setErr(er); } finally { setBusy(false); } };
  return (
    <div className={embedded ? '' : 'wrap'}><form className="auth card" onSubmit={submit}>
      {!embedded && <h1 style={{ fontSize: '2.4rem' }}>Connexion</h1>}<ErrorBox error={err} />
      <Field label="Adresse e-mail"><input type="email" autoComplete="email" required value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Mot de passe"><input type="password" autoComplete="current-password" required value={f.password} onChange={e => setF({ ...f, password: e.target.value })} /></Field>
      <button className="btn block" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
      <p style={{ marginTop: 16 }}>Pas encore de compte ? <Link to="/inscription">Créer un compte</Link></p>
    </form></div>
  );
}

export function Register() {
  const { refresh, toast } = useApp(); const after = useAfter(); const [sp] = useSearchParams();
  const [f, setF] = useState({ full_name: '', email: '', phone: '', password: '', account_type: sp.get('type') === 'pro' ? 'pro' : 'customer', company_name: '', tax_id: '', referral_code: sp.get('parrain') || '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const up = k => e => setF({ ...f, [k]: e.target.value });
  const submit = async e => {
    e.preventDefault(); setBusy(true); setErr(null);
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
    try { const r = await api.post('/api/auth/register', body); await refresh(); toast('Compte créé'); after(r.user); } catch (er) { setErr(er); } finally { setBusy(false); }
  };
  const fieldErr = n => err && err.body && err.body.details && (err.body.details.find(d => d.field === n) || {}).message;
  return (
    <div className="wrap"><form className="auth card" onSubmit={submit} style={{ maxWidth: 560 }}>
      <h1 style={{ fontSize: '2.4rem' }}>Créer un compte</h1><ErrorBox error={err && !(err.body && err.body.details) ? err : null} />
      <div className="row" style={{ marginBottom: 14 }}>
        <label className="row"><input type="radio" checked={f.account_type === 'customer'} onChange={() => setF({ ...f, account_type: 'customer' })} /> Particulier</label>
        <label className="row"><input type="radio" checked={f.account_type === 'pro'} onChange={() => setF({ ...f, account_type: 'pro' })} /> Professionnel</label></div>
      <div className="form-grid">
        <Field label="Nom complet" error={fieldErr('full_name')}><input required autoComplete="name" value={f.full_name} onChange={up('full_name')} /></Field>
        <Field label="Téléphone (Mobile Money)" error={fieldErr('phone')}><input type="tel" autoComplete="tel" placeholder="+229 97 00 00 00" value={f.phone} onChange={up('phone')} /></Field>
        <Field label="Adresse e-mail" error={fieldErr('email')}><input type="email" required autoComplete="email" value={f.email} onChange={up('email')} /></Field>
        <Field label="Mot de passe" hint="8 caractères minimum, avec une lettre et un chiffre." error={fieldErr('password')}><input type="password" required autoComplete="new-password" value={f.password} onChange={up('password')} /></Field>
        {f.account_type === 'pro' && <>
          <Field label="Nom de l'entreprise" error={fieldErr('company_name')}><input required value={f.company_name} onChange={up('company_name')} /></Field>
          <Field label="IFU (optionnel)"><input value={f.tax_id} onChange={up('tax_id')} /></Field>
          <p className="alert info full" style={{ gridColumn: '1/-1' }}>Les tarifs professionnels s'activent après validation de votre compte par notre équipe.</p></>}
        <Field label="Code de parrainage (optionnel)"><input value={f.referral_code} onChange={up('referral_code')} /></Field>
      </div>
      <button className="btn block" disabled={busy}>{busy ? 'Création…' : 'Créer mon compte'}</button>
      <p style={{ marginTop: 16 }}>Déjà inscrit ? <Link to="/connexion">Se connecter</Link></p>
    </form></div>
  );
}
