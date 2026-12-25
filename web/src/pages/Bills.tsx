// Bill history, one bill, and returns or exchanges.
import { Ban, MessageCircle, Minus, Plus, Printer, Receipt, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { CreditNoteDoc, InvoiceDoc } from '../documents.tsx';
import { api, dateTime, go, has, LIST_PAGE, rupees, useLoad, whatsapp, type Me } from '../lib.ts';
import { Badge, Button, Card, Choice, Chips, Empty, Field, Modal, PageHeader, Printable, Problem, SearchBox, useAction } from '../ui.tsx';
import { invoiceMessage } from './Sell.tsx';

export function Bills({ me }: { me: Me }) {
  const [tab, setTab] = useState('bills');
  const [search, setSearch] = useState('');
  const [pages, setPages] = useState(1);
  const bills = useLoad<any[]>(`/bills?q=${encodeURIComponent(search)}`, search ? 200 : 0);
  const returns = useLoad<any[]>(tab === 'returns' ? '/returns' : null);
  const [older, setOlder] = useState<any[]>([]);
  const { run } = useAction();
  const list = [...(bills.data ?? []), ...older];

  const showMore = () => run(async () => {
    setOlder([...older, ...(await api(`/bills?q=${encodeURIComponent(search)}&offset=${pages * LIST_PAGE}`))]);
    setPages(pages + 1);
  });

  return (
    <>
      <PageHeader title="Bills" about="Every sale you have made. Open one to print it, send it, or take a return." />
      {has(me, 'returns') && <Chips value={tab} onChange={setTab} options={[{ value: 'bills', label: 'Sales' }, { value: 'returns', label: 'Returns' }]} />}
      {tab === 'bills' ? (
        <>
          <div className="row">
            <SearchBox value={search} placeholder="Customer mobile, or bill number (like 12)" onChange={(v) => { setSearch(v); setOlder([]); setPages(1); }} />
          </div>
          <Problem>{bills.error}</Problem>
          <Card pad={false}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Bill</th><th>Customer</th><th>When</th><th></th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {list.map((b) => (
                    <tr key={b.id} className="click" tabIndex={0} onClick={() => go(`bills/${b.id}`)} onKeyDown={(e) => e.key === 'Enter' && go(`bills/${b.id}`)}>
                      <td><strong>{b.invoice_no}</strong></td>
                      <td>{b.name}<br /><small>{b.mobile}</small></td>
                      <td><small>{dateTime(b.created_at)}</small></td>
                      <td>{b.status === 'cancelled' ? <Badge tone="red">Cancelled</Badge> : b.has_return && <Badge tone="amber">Has return</Badge>}</td>
                      <td className="num"><strong>{rupees(b.total)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {bills.data && !list.length && <Empty icon={Receipt} title={search ? 'No bill found' : 'No sales yet'} text={search ? 'Type the full 10-digit mobile number or the bill number.' : 'Your bills will appear here.'} />}
          </Card>
          {list.length === pages * LIST_PAGE && <Button tone="soft" onClick={showMore}>Show older bills</Button>}
        </>
      ) : (
        <Card pad={false}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Credit note</th><th>Customer</th><th>Reason</th><th>Refund</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {returns.data?.map((r) => (
                  <tr key={r.id} className="click" onClick={() => go(`returns/${r.id}`)}>
                    <td><strong>{r.note_no}</strong><br /><small>{r.invoice_no} · {dateTime(r.created_at)}</small></td>
                    <td>{r.name}</td>
                    <td>{r.reason}</td>
                    <td>{r.refund_method === 'credit' ? <Badge tone="blue">Credit left {rupees(r.credit_balance)}</Badge> : <Badge>{r.refund_method}</Badge>}</td>
                    <td className="num"><strong>{rupees(r.total)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {returns.data && !returns.data.length && <Empty icon={Undo2} title="No returns yet" text="To take a return, open the original bill." />}
        </Card>
      )}
    </>
  );
}

export function BillPage({ me, id }: { me: Me; id: string }) {
  const { data: bill, error, reload } = useLoad<any>(`/bills/${id}`);
  const [dialog, setDialog] = useState<'cancel' | 'return' | null>(null);
  const [reason, setReason] = useState('');
  const { busy, run } = useAction();
  if (!bill) return <><PageHeader title="Bill" back={() => go('bills')} /><Problem>{error}</Problem></>;

  const returnable = bill.status === 'completed' && has(me, 'returns') && (me.user.role === 'owner' || me.shop.cashier_can_return)
    && bill.lines.some((l: any) => l.variant_id && l.returned < l.quantity);

  return (
    <>
      <PageHeader title={bill.invoice_no} about={`${bill.customer.name} · ${dateTime(bill.created_at)} · ${rupees(bill.total)}`} back={() => history.back()}>
        <Button icon={Printer} onClick={() => window.print()}>Print</Button>
        {has(me, 'whatsapp') && <Button tone="soft" icon={MessageCircle} onClick={() => whatsapp(bill.customer.mobile, invoiceMessage(bill))}>WhatsApp</Button>}
        {returnable && <Button tone="soft" icon={Undo2} onClick={() => setDialog('return')}>Return or exchange</Button>}
        {me.user.role === 'owner' && bill.status === 'completed' && !bill.returns.length && (
          <Button tone="danger" icon={Ban} onClick={() => setDialog('cancel')}>Cancel bill</Button>
        )}
      </PageHeader>
      {bill.returns.length > 0 && (
        <Card title="Returned from this bill">
          {bill.returns.map((r: any) => (
            <a className="line-item" key={r.id} href={`#/returns/${r.id}`}><div><strong>{r.note_no}</strong><small>{dateTime(r.created_at)}</small></div><strong>{rupees(r.total)}</strong></a>
          ))}
        </Card>
      )}
      <Printable page={me.shop.receipt_paper}><InvoiceDoc bill={bill} paper={me.shop.receipt_paper} logo={me.shop.logo} /></Printable>

      {dialog === 'cancel' && (
        <Modal title="Cancel this bill?" about="Use this only for a bill made by mistake. Stock is put back and the money is recorded as given back."
          onClose={() => setDialog(null)}
          onSubmit={() => run(async () => { await api(`/bills/${id}/cancel`, { reason }); setDialog(null); await reload(); }, 'Bill cancelled')}
          footer={<><Button tone="soft" onClick={() => setDialog(null)}>Keep the bill</Button><Button type="submit" tone="danger" disabled={busy}>Cancel the bill</Button></>}>
          <Field label="Why?"><input autoFocus required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Modal>
      )}
      {dialog === 'return' && <ReturnDialog bill={bill} onClose={() => setDialog(null)} />}
    </>
  );
}

function ReturnDialog({ bill, onClose }: { bill: any; onClose: () => void }) {
  const lines = bill.lines.filter((l: any) => l.variant_id && l.returned < l.quantity);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState<'credit' | 'cash' | 'upi' | 'card'>('credit');
  const [requestKey] = useState(() => crypto.randomUUID());
  const { busy, run } = useAction();
  const estimate = lines.reduce((n: number, l: any) => n + Math.round((l.total * (picked[l.id] ?? 0)) / l.quantity), 0);
  const count = Object.values(picked).reduce((n, q) => n + q, 0);

  const save = () => {
    if (!count) return;
    run(async () => {
      const note = await api('/returns', {
        requestKey, billId: bill.id, reason, refundMethod: refund,
        items: lines.filter((l: any) => picked[l.id]).map((l: any) => ({ billLineId: l.id, quantity: picked[l.id], resalable: !damaged[l.id] })),
      });
      go(`returns/${note.id}`);
    }, 'Return saved');
  };

  return (
    <Modal wide title="Return or exchange" about="Choose what came back. For an exchange, keep it as store credit and then sell the new item."
      onClose={onClose} onSubmit={save}
      footer={<><Button tone="soft" onClick={onClose}>Close</Button>
        <Button type="submit" size="lg" disabled={!count || busy}>{count ? `Save return · about ${rupees(Math.round(estimate / 100) * 100)}` : 'Choose items'}</Button></>}>
      {lines.map((l: any) => {
        const max = l.quantity - l.returned;
        const q = picked[l.id] ?? 0;
        return (
          <div className="line-item" key={l.id}>
            <div><strong>{l.description}</strong><small>Bought {l.quantity}{l.returned > 0 && `, ${l.returned} already returned`}</small></div>
            <div className="row" style={{ alignItems: 'center' }}>
              {q > 0 && (
                <label className="row" style={{ gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={!!damaged[l.id]} onChange={(e) => setDamaged({ ...damaged, [l.id]: e.target.checked })} />
                  <small>Damaged, do not restock</small>
                </label>
              )}
              <div className="stepper">
                <button type="button" aria-label={`Return one less ${l.description}`} disabled={!q} onClick={() => setPicked({ ...picked, [l.id]: q - 1 })}><Minus size={15} /></button>
                <span>{q}</span>
                <button type="button" aria-label={`Return one more ${l.description}`} disabled={q >= max} onClick={() => setPicked({ ...picked, [l.id]: q + 1 })}><Plus size={15} /></button>
              </div>
            </div>
          </div>
        );
      })}
      <Field label="Why is it being returned?">
        <input required list="reasons" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <datalist id="reasons">{['Size does not fit', 'Colour or design', 'Damaged or defective', 'Changed mind'].map((r) => <option key={r} value={r} />)}</datalist>
      <Field label="Give the money back as">
        <Choice value={refund} onChange={setRefund} options={[
          { value: 'credit', label: 'Store credit' }, { value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' },
        ]} />
      </Field>
    </Modal>
  );
}

export function ReturnPage({ me, id }: { me: Me; id: string }) {
  const { data: note, error } = useLoad<any>(`/returns/${id}`);
  if (!note) return <><PageHeader title="Return" back={() => history.back()} /><Problem>{error}</Problem></>;
  return (
    <>
      <PageHeader title={note.note_no} about={`${note.customer.name} · ${rupees(note.total)} ${note.refund_method === 'credit' ? 'kept as store credit' : 'refunded'}`} back={() => go(`bills/${note.bill_id}`)}>
        <Button icon={Printer} onClick={() => window.print()}>Print</Button>
        {note.refund_method === 'credit' && note.credit_balance > 0 && <Button tone="soft" onClick={() => go('sell')}>Sell the exchange item</Button>}
      </PageHeader>
      <Printable page={me.shop.receipt_paper}><CreditNoteDoc note={note} paper={me.shop.receipt_paper} logo={me.shop.logo} /></Printable>
    </>
  );
}
