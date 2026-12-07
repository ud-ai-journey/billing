import { useEffect, useState } from 'react';
import { api, BILL_PAGE, rupees, type Me } from './api.ts';
import { Invoice } from './Invoice.tsx';
import { Modal } from './ui.tsx';

export function Bills({ me }: { me: Me }) {
  const [search, setSearch] = useState('');
  const [bills, setBills] = useState<any[]>([]);
  const [open, setOpen] = useState<any>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [reason, setReason] = useState<string | null>(null);

  const load = async (offset = 0) => {
    try {
      const page = await api<any[]>(`/bills?q=${encodeURIComponent(search)}&offset=${offset}`);
      setBills((current) => (offset ? [...current, ...page] : page));
      setMore(page.length === BILL_PAGE);
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => {
    const timer = setTimeout(load, search ? 200 : 0);
    return () => clearTimeout(timer);
  }, [search]);

  const view = (id: string) => api(`/bills/${id}`).then(setOpen, (e) => setError(e.message));

  async function cancel() {
    try {
      await api(`/bills/${open.id}/cancel`, { reason });
      setReason(null);
      await view(open.id);
      await load();
    } catch (e) { setError((e as Error).message); }
  }

  if (open) {
    return (
      <section>
        <div className="row no-print">
          <button onClick={() => window.print()}>Print</button>
          <button className="plain" onClick={() => setOpen(null)}>Back to bills</button>
          {me.user.role === 'owner' && open.status === 'completed' && (
            <button className="plain" onClick={() => { setError(''); setReason(''); }}>Cancel this bill</button>
          )}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <Invoice bill={open} paper={me.shop.receipt_paper} />
        {reason !== null && (
          <Modal title={`Cancel ${open.invoice_no}?`} onClose={() => setReason(null)} onSubmit={cancel}>
            <label>Reason<input autoFocus required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            {error && <p className="error" role="alert">{error}</p>}
            <button>Cancel the bill</button>
          </Modal>
        )}
      </section>
    );
  }

  return (
    <section>
      <label>Mobile number, bill number (e.g. 12) or full invoice number<input value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <table>
        <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead>
        <tbody>
          {bills.map((b) => (
            <tr key={b.id}>
              <td><button className="link" onClick={() => view(b.id)}>{b.invoice_no}</button></td>
              <td>{new Date(b.created_at).toLocaleString('en-IN')}</td>
              <td>{b.name} · {b.mobile}</td>
              <td>{rupees(b.total)}</td>
              <td>{b.status}</td>
            </tr>
          ))}
          {!bills.length && <tr><td colSpan={5} className="muted">No bills found</td></tr>}
        </tbody>
      </table>
      {more && <button className="plain" onClick={() => load(bills.length)}>Show more</button>}
    </section>
  );
}
