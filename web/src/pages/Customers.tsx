import { MessageCircle, Pencil, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, date, dateTime, go, has, LIST_PAGE, rupees, stateName, useLoad, whatsapp, type Me } from '../lib.ts';
import { Badge, Button, Card, Empty, Field, Modal, PageHeader, Problem, SearchBox, StateSelect, useAction } from '../ui.tsx';
import { STATUS } from './Home.tsx';

export function Customers() {
  const [search, setSearch] = useState('');
  const [extra, setExtra] = useState<any[]>([]);
  const { data, error } = useLoad<any[]>(`/customers?q=${encodeURIComponent(search)}`, search ? 200 : 0);
  const { run } = useAction();
  useEffect(() => setExtra([]), [data]);
  const list = [...(data ?? []), ...extra];
  return (
    <>
      <PageHeader title="Customers" about="Everyone who has bought from you. They are added automatically when you bill them." />
      <div className="row"><SearchBox value={search} onChange={setSearch} placeholder="Search by name or mobile number" /></div>
      <Problem>{error}</Problem>
      <Card pad={false}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Customer</th><th>Mobile</th><th className="num">Visits</th><th className="num">Total spent</th><th>Last visit</th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="click" tabIndex={0} onClick={() => go(`customers/${c.id}`)} onKeyDown={(e) => e.key === 'Enter' && go(`customers/${c.id}`)}>
                  <td><strong>{c.name}</strong></td><td>{c.mobile}</td><td className="num">{c.visits}</td>
                  <td className="num"><strong>{rupees(c.spent, false)}</strong></td>
                  <td><small>{c.last_visit ? date(c.last_visit) : '—'}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && !list.length && <Empty icon={Users} title={search ? 'No customer found' : 'No customers yet'} />}
      </Card>
      {data?.length === LIST_PAGE && extra.length % LIST_PAGE === 0 && (
        <Button tone="soft" onClick={() => run(async () => setExtra([...extra, ...(await api(`/customers?q=${encodeURIComponent(search)}&offset=${list.length}`))]))}>Show more</Button>
      )}
    </>
  );
}

export function CustomerPage({ me, id }: { me: Me; id: string }) {
  const { data: c, error, reload } = useLoad<any>(`/customers/${id}`);
  const [edit, setEdit] = useState<any>(null);
  const { busy, run } = useAction();
  if (!c) return <><PageHeader title="Customer" back={() => history.back()} /><Problem>{error}</Problem></>;
  const owner = me.user.role === 'owner';
  const field = (key: 'name' | 'mobile' | 'email' | 'address' | 'notes', label: string) => (
    <Field label={label}><input value={edit[key]} disabled={key === 'mobile' && !owner} required={key === 'name' || key === 'mobile'} onChange={(e) => setEdit({ ...edit, [key]: e.target.value })} /></Field>
  );
  return (
    <>
      <PageHeader title={c.name} about={[c.mobile, c.email, c.address, stateName(c.state_code)].filter(Boolean).join(' · ')} back={() => history.back()}>
        {has(me, 'whatsapp') && <Button tone="soft" icon={MessageCircle} onClick={() => whatsapp(c.mobile, `Hello ${c.name}, `)}>WhatsApp</Button>}
        <Button tone="soft" icon={Pencil} onClick={() => setEdit({ ...c })}>Edit details</Button>
      </PageHeader>
      <div className="stats">
        <section className="card stat"><small>Total spent</small><span className="figure">{rupees(c.spent, false)}</span></section>
        <section className="card stat"><small>Visits</small><span className="figure">{c.visits}</span></section>
        <section className="card stat"><small>Store credit</small><span className="figure">{rupees(c.credit, false)}</span></section>
      </div>
      {c.notes && <p className="note info">{c.notes}</p>}
      <div className="grid2">
        <Card title="Purchases">
          {c.bills.map((b: any) => (
            <a className="line-item" key={b.id} href={`#/bills/${b.id}`}>
              <div><strong>{b.invoice_no}</strong><small>{dateTime(b.created_at)}</small></div>
              <span>{b.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>} <strong>{rupees(b.total)}</strong></span>
            </a>
          ))}
          {!c.bills.length && <p><small>No purchases yet.</small></p>}
        </Card>
        {has(me, 'stitching') && (
          <Card title="Stitching and measurements">
            {c.stitching.map((o: any) => (
              <a className="line-item" key={o.id} href={`#/stitching/${o.id}`}>
                <div><strong>{o.garment_type} · {o.order_no}</strong>
                  <small>{date(o.created_at)}{o.measurements.length > 0 && ` · ${o.measurements.map((m: any) => `${m.name} ${m.value}`).join(', ')}`}</small></div>
                <Badge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Badge>
              </a>
            ))}
            {!c.stitching.length && <p><small>No stitching orders yet.</small></p>}
          </Card>
        )}
      </div>
      {edit && (
        <Modal title="Edit customer" about="Bills already made keep the old details." onClose={() => setEdit(null)}
          onSubmit={() => run(async () => { await api(`/customers/${id}`, owner ? edit : { ...edit, mobile: undefined }); setEdit(null); await reload(); }, 'Saved')}
          footer={<><Button tone="soft" onClick={() => setEdit(null)}>Close</Button><Button type="submit" disabled={busy}>Save</Button></>}>
          {field('name', 'Name')}{field('mobile', owner ? 'Mobile' : 'Mobile (only the owner can change it)')}
          {edit.mobile !== c.mobile && <p className="note">You are changing this customer's mobile number from {c.mobile}. Check it carefully.</p>}{field('email', 'Email')}{field('address', 'Address')}
          <Field label="State"><StateSelect value={edit.state_code} onChange={(state_code) => setEdit({ ...edit, state_code })} /></Field>
          {field('notes', 'Notes (preferences, fitting, anything to remember)')}
        </Modal>
      )}
    </>
  );
}
