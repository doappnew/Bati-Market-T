import { useMemo, useState } from 'react';
import { api, qs } from '../api';
import { useLoad, Loading, ErrorBox, Field, fcfa } from '../ui';

const iso = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
function presets() {
  const t = new Date(); const y = t.getFullYear(), m = t.getMonth();
  return {
    today: ['Aujourd\'hui', iso(t), iso(t), 'day'], d7: ['7 jours', iso(addDays(t, -6)), iso(t), 'day'], d30: ['30 jours', iso(addDays(t, -29)), iso(t), 'day'],
    month: ['Ce mois', iso(new Date(y, m, 2)).slice(0, 8) + '01', iso(t), 'day'], q: ['Ce trimestre', `${y}-${String(Math.floor(m / 3) * 3 + 1).padStart(2, '0')}-01`, iso(t), 'week'],
    year: ['Cette année', `${y}-01-01`, iso(t), 'month'], all: ['Tout', '2020-01-01', iso(t), 'year'],
  };
}
const delta = (a, b) => b === 0 ? (a > 0 ? '+100 %' : '—') : `${a >= b ? '+' : ''}${Math.round((a - b) / b * 100)} %`;

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map(r => r.gross));
  return (<div className="acct-bars" role="img" aria-label="Encaissements par période">{rows.map(r => (
    <div className="acct-bar" key={r.bucket} title={`${r.label} : ${fcfa(r.gross)}`}>
      <div className="stack" style={{ height: `${Math.max(2, r.gross / max * 100)}%` }}>
        <i className="b-prod" style={{ flex: r.products }} /><i className="b-serv" style={{ flex: r.services }} /><i className="b-fee" style={{ flex: r.fees }} />
      </div><span>{r.label.replace('Sem. du ', '')}</span></div>))}</div>);
}

export default function Accounting() {
  const P = useMemo(presets, []); const [key, setKey] = useState('month');
  const [range, setRange] = useState({ from: P.month[1], to: P.month[2], group: P.month[3] });
  const { data, loading, error } = useLoad(() => api.get('/api/admin/accounting' + qs(range)), [range.from, range.to, range.group]);
  const pick = k => { setKey(k); setRange({ from: P[k][1], to: P[k][2], group: P[k][3] }); };
  const q = qs(range); const t = data && data.totals; const pt = data && data.previous.totals;
  return (<>
    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}><h1 style={{ margin: 0 }}>Comptabilité</h1>
      <div className="row"><a className="btn ghost small" href={`/api/admin/accounting.pdf${q}`}>État PDF</a><a className="btn ghost small" href={`/api/admin/accounting.csv${q}`}>Export CSV</a></div></div>
    <div className="card"><div className="row" style={{ gap: 6 }}>{Object.entries(P).map(([k, v]) => <button key={k} className={`btn small ${key === k ? '' : 'ghost'}`} onClick={() => pick(k)}>{v[0]}</button>)}</div>
      <div className="row" style={{ marginTop: 12, alignItems: 'end' }}>
        <Field label="Du"><input type="date" value={range.from} onChange={e => { setKey('custom'); setRange({ ...range, from: e.target.value }); }} /></Field>
        <Field label="Au"><input type="date" value={range.to} onChange={e => { setKey('custom'); setRange({ ...range, to: e.target.value }); }} /></Field>
        <Field label="Regrouper par"><select value={range.group} onChange={e => setRange({ ...range, group: e.target.value })}><option value="day">Jour</option><option value="week">Semaine</option><option value="month">Mois</option><option value="year">Année</option></select></Field></div></div>
    <ErrorBox error={error} />{loading && !data ? <Loading /> : data && <>
      <div className="kpis">
        <div className="kpi"><small>Encaissé net</small><b>{fcfa(t.net)}</b><em>{delta(t.net, pt.net)} vs période précédente</em></div>
        <div className="kpi"><small>Produits</small><b>{fcfa(t.products)}</b><em>{t.orders} commande(s)</em></div>
        <div className="kpi"><small>Services</small><b>{fcfa(t.services)}</b><em>{t.requests} demande(s)</em></div>
        <div className="kpi"><small>Frais de devis</small><b>{fcfa(t.fees)}</b><em>{t.payments} paiement(s)</em></div>
        <div className="kpi"><small>Remboursements</small><b>{fcfa(t.refunds)}</b></div>
        <div className="kpi"><small>Paiement moyen</small><b>{fcfa(t.avg_payment)}</b></div>
        <div className="kpi"><small>Devis acceptés</small><b>{t.accepted}</b><em>{t.quoted} en attente · {t.declined} refusé(s)</em></div>
        <div className="kpi"><small>Taux d'acceptation</small><b>{t.accepted + t.declined ? Math.round(t.accepted / (t.accepted + t.declined) * 100) : 0} %</b></div>
      </div>
      <div className="card"><h3>Encaissements par période</h3>{data.rows.length ? <><Bars rows={data.rows} /><div className="legend"><span><i className="b-prod" />Produits</span><span><i className="b-serv" />Services</span><span><i className="b-fee" />Frais de devis</span></div></> : <p className="muted">Aucun encaissement sur cette période.</p>}</div>
      <div className="card"><h3>Journal par période</h3><div className="table-wrap"><table className="t"><thead><tr><th>Période</th><th className="num">Produits</th><th className="num">Services</th><th className="num">Frais de devis</th><th className="num">Remboursements</th><th className="num">Net</th></tr></thead>
        <tbody>{data.rows.map(r => <tr key={r.bucket}><td>{r.label}</td><td className="num">{fcfa(r.products)}</td><td className="num">{fcfa(r.services)}</td><td className="num">{fcfa(r.fees)}</td><td className="num">{r.refunds ? '− ' + fcfa(r.refunds) : '—'}</td><td className="num"><b>{fcfa(r.net)}</b></td></tr>)}
          <tr className="total"><td><b>Total</b></td><td className="num"><b>{fcfa(t.products)}</b></td><td className="num"><b>{fcfa(t.services)}</b></td><td className="num"><b>{fcfa(t.fees)}</b></td><td className="num"><b>{t.refunds ? '− ' + fcfa(t.refunds) : '—'}</b></td><td className="num"><b>{fcfa(t.net)}</b></td></tr></tbody></table></div></div>
      <div className="two" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="card"><h3>Produits les plus vendus</h3>{data.top_products.length ? data.top_products.map(p => <div className="hbar" key={p.name} style={{ gridTemplateColumns: '1fr 60px 110px' }}><span>{p.name}</span><b>{p.qty}</b><span className="right">{fcfa(p.revenue)}</span></div>) : <p className="muted">Aucune vente.</p>}</div>
        <div className="card"><h3>Services les plus demandés</h3>{data.top_services.length ? data.top_services.map(p => <div className="hbar" key={p.name} style={{ gridTemplateColumns: '1fr 60px 110px' }}><span>{p.name}</span><b>{p.n}</b><span className="right">{fcfa(p.revenue)}</span></div>) : <p className="muted">Aucune demande.</p>}</div>
      </div>
    </>}
  </>);
}

const KINDS = [['sales', 'Ventes (commandes)'], ['payments', 'Paiements et reçus'], ['services', 'Demandes de services et devis'], ['customers', 'Clients'], ['stock', 'Stocks']];
export function Exports() {
  const t = new Date(); const [f, setF] = useState({ from: `${t.getFullYear()}-01-01`, to: iso(t) });
  return (<><h1>Exports de données</h1><p className="muted">Fichiers CSV ouvrables dans Excel ou Google Sheets (montants en milli-π : 1000 = 1 π).</p>
    <div className="card"><div className="row"><Field label="Du"><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></Field><Field label="Au"><input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></Field></div>
      <div className="row" style={{ marginTop: 8 }}>{KINDS.map(([k, l]) => <a key={k} className="btn ghost" href={`/api/admin/reports/${k}.csv${qs(f)}`}>{l}</a>)}</div></div>
    <div className="card"><h3>État comptable</h3><div className="row"><a className="btn" href={`/api/admin/accounting.pdf${qs({ ...f, group: 'month' })}`}>PDF de la période</a><a className="btn ghost" href={`/api/admin/accounting.csv${qs({ ...f, group: 'month' })}`}>CSV par mois</a></div></div></>);
}
