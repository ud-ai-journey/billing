import { useEffect, useState } from 'react';
import { api, rupees, type Me } from './api.ts';

type Summary = {
  sales: number;
  bills: number;
  pieces: number;
  payments: { method: string; amount: number }[];
  top: { description: string; quantity: number }[];
  lowStock: { description: string; stock: number }[];
};

const PERIODS = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year']];

export function Home({ backup }: { backup: Me['backup'] }) {
  const stale = !backup.last || Date.now() - new Date(backup.last).getTime() > 48 * 3600_000;
  const [period, setPeriod] = useState('today');
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    api<Summary>(`/summary?period=${period}`).then(
      (r) => { if (!stale) setData(r); },
      (e) => { if (!stale) setError(e.message); },
    );
    return () => { stale = true; };
  }, [period]);

  const list = (title: string, rows: [string, string][], empty: string) => (
    <section>
      <h3>{title}</h3>
      {rows.map(([label, value]) => <div className="stat-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}
      {!rows.length && <p className="muted">{empty}</p>}
    </section>
  );

  return (
    <>
      <div className="page-head">
        <h1>Home</h1>
        <div className="chips">
          {PERIODS.map(([value, label]) => (
            <button key={value} className={period === value ? 'chip on' : 'chip'} onClick={() => setPeriod(value)}>{label}</button>
          ))}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {stale ? (
        <p className="notice bad">No recent data copy. Restart the app and check its window for errors.</p>
      ) : (
        <p className="muted">
          Data copy saved {new Date(backup.last!).toLocaleString('en-IN')}. Copy the shop-data folder to a pen drive regularly.
        </p>
      )}
      {data && (
        <>
          <div className="stats">
            <section><small>Sales</small><div className="figure">{rupees(data.sales)}</div></section>
            <section><small>Bills</small><div className="figure">{data.bills}</div></section>
            <section><small>Pieces sold</small><div className="figure">{data.pieces}</div></section>
            <section><small>Average bill</small><div className="figure">{rupees(data.bills ? Math.round(data.sales / data.bills) : 0)}</div></section>
          </div>
          <div className="columns">
            {list('Best sellers', data.top.map((t) => [t.description, `${t.quantity} sold`]), 'Nothing sold yet.')}
            {list('Money received', data.payments.map((p) => [p.method.toUpperCase(), rupees(p.amount)]), 'No payments yet.')}
            {list('Running low', data.lowStock.map((s) => [s.description, `${s.stock} left`]), 'Stock looks fine.')}
          </div>
        </>
      )}
    </>
  );
}
