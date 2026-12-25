// Stitching orders: take an order, track it, deliver and bill it.
import { Check, IndianRupee, MessageCircle, Pencil, Plus, Printer, Scissors, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { StitchingDoc } from '../documents.tsx';
import { addDays, api, date, go, has, isoToday, rupees, toPaise, useLoad, whatsapp, type Me } from '../lib.ts';
import { Badge, Button, Card, Choice, Chips, Empty, Field, Modal, PageHeader, Printable, Problem, SearchBox, useAction } from '../ui.tsx';
import { CustomerPicker, nobody, pickedProblem, type Picked } from './CustomerPicker.tsx';
import { STATUS } from './Home.tsx';

const FLOW = ['received', 'in_progress', 'trial', 'ready'] as const;
type Method = 'cash' | 'upi' | 'card';
const METHODS = [{ value: 'cash' as const, label: 'Cash' }, { value: 'upi' as const, label: 'UPI' }, { value: 'card' as const, label: 'Card' }];

export function Stitching({ me }: { me: Me }) {
  const [filter, setFilter] = useState('open');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const { data, error } = useLoad<any[]>(`/stitching?${new URLSearchParams({ filter, q: search })}`, search ? 200 : 0);
  const allowed = me.user.role === 'owner' || me.shop.cashier_can_stitch;
  return (
    <>
      <PageHeader title="Stitching" about="Orders waiting to be stitched and delivered, soonest first.">
        {allowed && <Button icon={Plus} onClick={() => setAdding(true)}>New stitching order</Button>}
      </PageHeader>
      <div className="row between">
        <SearchBox value={search} onChange={setSearch} placeholder="Search name, mobile or order number" />
        <Chips value={filter} onChange={setFilter} options={[
          { value: 'open', label: 'All open' }, ...FLOW.map((s) => ({ value: s, label: STATUS[s].label })), { value: 'delivered', label: 'Delivered' },
        ]} />
      </div>
      <Problem>{error}</Problem>
      <Card pad={false}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Order</th><th>Customer</th><th>Deliver by</th><th>Status</th><th className="num">Charges</th></tr></thead>
            <tbody>
              {data?.map((o) => {
                const late = o.due_date && o.due_date < isoToday() && !['delivered', 'cancelled'].includes(o.status);
                return (
                  <tr key={o.id} className="click" tabIndex={0} onClick={() => go(`stitching/${o.id}`)} onKeyDown={(e) => e.key === 'Enter' && go(`stitching/${o.id}`)}>
                    <td><strong>{o.garment_type}</strong><br /><small>{o.order_no}{o.tailor && ` · ${o.tailor}`}</small></td>
                    <td>{o.name}<br /><small>{o.mobile}</small></td>
                    <td>{o.due_date ? date(o.due_date) : <small>Not fixed</small>} {late && <Badge tone="red">Late</Badge>}</td>
                    <td><Badge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Badge></td>
                    <td className="num"><strong>{rupees(o.total)}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data && !data.length && <Empty icon={Scissors} title="No orders here" text="Take a new order when a customer wants something stitched or altered." />}
      </Card>
      {adding && <OrderForm me={me} onClose={() => setAdding(false)} onSaved={(id) => go(`stitching/${id}`)} />}
    </>
  );
}

function OrderForm({ me, order, onClose, onSaved }: { me: Me; order?: any; onClose: () => void; onSaved: (id: string) => void }) {
  const templates = useLoad<{ garment_type: string; fields: string[] }[]>('/stitching/templates');
  const [customer, setCustomer] = useState<Picked>(() => nobody(me.shop.state_code));
  const [f, setF] = useState({
    garmentType: order?.garment_type ?? '',
    instructions: order?.instructions ?? '',
    ownMaterial: order?.own_material ?? true,
    materialNote: order?.material_note ?? '',
    tailor: order?.tailor ?? '',
    charge: order ? String(order.charge / 100) : '',
    dueDate: order ? order.due_date ?? '' : addDays(isoToday(), 7),
    advance: '',
    advanceMethod: 'cash' as Method,
  });
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((order?.measurements ?? []).map((m: any) => [m.name, m.value])));
  const [extraFields, setExtraFields] = useState<string[]>([]);
  const [newField, setNewField] = useState('');
  const addField = () => {
    if (newField.trim()) setExtraFields([...extraFields, newField.trim()]);
    setNewField('');
  };
  const [extras, setExtras] = useState<{ name: string; charge: string }[]>(order?.extras.map((e: any) => ({ name: e.name, charge: String(e.charge / 100) })) ?? []);
  const { busy, run } = useAction();
  const [error, setError] = useState('');

  const template = templates.data?.find((t) => t.garment_type === f.garmentType)?.fields ?? [];
  const fields = [...new Set([...template, ...(order?.measurements ?? []).map((m: any) => m.name), ...extraFields])];
  const total = toPaise(f.charge) + extras.reduce((n, e) => n + toPaise(e.charge), 0);

  function save() {
    const problem = order ? '' : pickedProblem(customer);
    if (problem) return setError(problem);
    setError('');
    run(async () => {
      const body = {
        ...f,
        charge: toPaise(f.charge),
        advance: toPaise(f.advance),
        measurements: fields.map((name) => ({ name, value: values[name] ?? '' })),
        extras: extras.map((e) => ({ name: e.name, charge: toPaise(e.charge) })),
      };
      if (order) { await api(`/stitching/${order.id}`, body); onSaved(order.id); return; }
      const saved = await api('/stitching', { ...body, customer: { mobile: customer.mobile, name: customer.name.trim(), stateCode: customer.stateCode } });
      onSaved(saved.id);
    }, order ? 'Order updated' : 'Order saved');
  }

  return (
    <Modal wide title={order ? `Edit ${order.order_no}` : 'New stitching order'} about="Only the garment and charge are needed. Everything else is optional." onClose={onClose} onSubmit={save}
      footer={<><strong style={{ marginRight: 'auto', alignSelf: 'center' }}>Total {rupees(total)}</strong><Button tone="soft" onClick={onClose}>Close</Button><Button type="submit" disabled={busy}>Save order</Button></>}>
      {!order && <CustomerPicker value={customer} onChange={setCustomer} shopState={me.shop.state_code} />}
      <Problem>{error}</Problem>
      <div className="row">
        <Field label="What is being stitched?" grow>
          <input required list="garments" value={f.garmentType} onChange={(e) => setF({ ...f, garmentType: e.target.value })} placeholder="Choose or type" />
        </Field>
        <datalist id="garments">{templates.data?.map((t) => <option key={t.garment_type} value={t.garment_type} />)}</datalist>
        <Field label="Stitching charge ₹"><input required type="number" min={0} step="0.01" value={f.charge} onChange={(e) => setF({ ...f, charge: e.target.value })} /></Field>
        <Field label="Deliver by"><input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
      </div>
      <Choice value={f.ownMaterial ? 'own' : 'shop'} onChange={(v) => setF({ ...f, ownMaterial: v === 'own' })}
        options={[{ value: 'own', label: "Customer's own cloth" }, { value: 'shop', label: 'Cloth from our shop' }]} />
      <Field label="Cloth details" hint={f.ownMaterial ? undefined : 'Bill the cloth itself from "New sale" as a normal product.'}>
        <input value={f.materialNote} onChange={(e) => setF({ ...f, materialNote: e.target.value })} placeholder="e.g. 1 m green silk with border" />
      </Field>
      <div>
        <strong>Measurements</strong> <small>(all optional, in inches or as you write them)</small>
        <div className="row" style={{ marginTop: 8 }}>
          {fields.map((name) => <Field key={name} label={name}><input value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} /></Field>)}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <input style={{ width: 220 }} aria-label="Name of another measurement" placeholder="Another measurement…" value={newField}
            onChange={(e) => setNewField(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addField(); } }} />
          <Button tone="soft" size="sm" icon={Plus} onClick={addField}>Add</Button>
        </div>
      </div>
      <Field label="Special instructions"><textarea value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} placeholder="Neck design, fitting preference…" /></Field>
      <div>
        <strong>Extras</strong>
        {extras.map((x, i) => (
          <div className="row" key={i} style={{ marginTop: 8 }}>
            <Field label="Item" grow><input list="extras" value={x.name} onChange={(e) => setExtras(extras.map((y, n) => (n === i ? { ...y, name: e.target.value } : y)))} /></Field>
            <Field label="Charge ₹"><input type="number" min={0} value={x.charge} onChange={(e) => setExtras(extras.map((y, n) => (n === i ? { ...y, charge: e.target.value } : y)))} /></Field>
            <Button tone="ghost" size="sm" icon={Trash2} aria-label="Remove extra" onClick={() => setExtras(extras.filter((_, n) => n !== i))} />
          </div>
        ))}
        <datalist id="extras">{['Lining', 'Padding', 'Embroidery', 'Zip', 'Buttons', 'Lace', 'Piping'].map((e) => <option key={e} value={e} />)}</datalist>
        <div style={{ marginTop: 8 }}><Button tone="soft" size="sm" icon={Plus} onClick={() => setExtras([...extras, { name: '', charge: '' }])}>Add lining, embroidery…</Button></div>
      </div>
      <div className="row">
        <Field label="Tailor"><input value={f.tailor} onChange={(e) => setF({ ...f, tailor: e.target.value })} /></Field>
        {!order && <Field label="Advance taken ₹"><input type="number" min={0} step="0.01" value={f.advance} onChange={(e) => setF({ ...f, advance: e.target.value })} /></Field>}
        {!order && toPaise(f.advance) > 0 && <Field label="Advance paid by"><Choice value={f.advanceMethod} onChange={(advanceMethod) => setF({ ...f, advanceMethod })} options={METHODS} /></Field>}
      </div>
    </Modal>
  );
}

export function StitchingPage({ me, id }: { me: Me; id: string }) {
  const { data: o, error, reload } = useLoad<any>(`/stitching/${id}`);
  const [dialog, setDialog] = useState<'edit' | 'advance' | 'deliver' | 'cancel' | null>(null);
  const [sheet, setSheet] = useState<'receipt' | 'tailor'>('receipt');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<Method>('cash');
  const [reason, setReason] = useState('');
  const [requestKey] = useState(() => crypto.randomUUID());
  const quote = useLoad<any>(dialog === 'deliver' ? `/stitching/${id}/delivery` : null);
  const { busy, run } = useAction();
  if (!o) return <><PageHeader title="Stitching order" back={() => go('stitching')} /><Problem>{error}</Problem></>;

  const open = !['delivered', 'cancelled'].includes(o.status);
  const allowed = me.user.role === 'owner' || me.shop.cashier_can_stitch;
  const close = () => { setDialog(null); setAmount(''); };
  const print = (which: 'receipt' | 'tailor') => { setSheet(which); setTimeout(() => window.print(), 100); };

  return (
    <>
      <PageHeader title={`${o.garment_type} for ${o.name}`} about={`${o.order_no} · ${o.mobile} · ${o.due_date ? `deliver by ${date(o.due_date)}` : 'no delivery date'}`} back={() => go('stitching')}>
        <Button tone="soft" icon={Printer} onClick={() => print('receipt')}>Customer receipt</Button>
        <Button tone="soft" icon={Scissors} onClick={() => print('tailor')}>Tailor sheet</Button>
        {has(me, 'whatsapp') && (
          <Button tone="soft" icon={MessageCircle} onClick={() => whatsapp(o.mobile,
            `Hello ${o.name}, your ${o.garment_type} (${o.order_no}) is ${o.status === 'ready' ? 'ready to collect' : STATUS[o.status].label.toLowerCase()}.` +
            (o.due_date && o.status !== 'ready' ? ` Expected by ${date(o.due_date)}.` : '') + ` Balance: ${rupees(o.total - o.advance)}. ${o.shop_name}`)}>WhatsApp</Button>
        )}
      </PageHeader>

      <Card title="Progress" action={<Badge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Badge>}>
        {open && allowed ? (
          <>
            <p style={{ marginBottom: 12 }}><small>Tap to move the order along.</small></p>
            <Choice value={o.status} options={FLOW.map((s) => ({ value: s, label: STATUS[s].label, icon: FLOW.indexOf(s) < FLOW.indexOf(o.status) ? Check : undefined }))}
              onChange={(status) => run(async () => { await api(`/stitching/${id}/status`, { status }); await reload(); }, `Marked ${STATUS[status].label.toLowerCase()}`)} />
          </>
        ) : o.bill_id ? <Button tone="soft" onClick={() => go(`bills/${o.bill_id}`)}>See the bill</Button> : <small>This order is closed.</small>}
      </Card>

      <div className="grid2">
        <Card title="Payment">
          <dl className="totals">
            <dt>Stitching</dt><dd>{rupees(o.charge)}</dd>
            {o.extras.map((e: any) => <div style={{ display: 'contents' }} key={e.name}><dt>{e.name}</dt><dd>{rupees(e.charge)}</dd></div>)}
            <dt>Advance paid</dt><dd>−{rupees(o.advance)}</dd>
            <dt className="grand">Balance</dt><dd className="grand">{rupees(o.status === 'delivered' || o.status === 'cancelled' ? 0 : o.total - o.advance)}</dd>
          </dl>
          {open && allowed && (
            <div className="row" style={{ marginTop: 14 }}>
              <Button icon={Check} onClick={() => setDialog('deliver')}>Deliver and bill</Button>
              {o.advance < o.total && <Button tone="soft" icon={IndianRupee} onClick={() => setDialog('advance')}>Take advance</Button>}
              <Button tone="ghost" icon={Pencil} onClick={() => setDialog('edit')}>Edit</Button>
              {me.user.role === 'owner' && <Button tone="ghost" onClick={() => setDialog('cancel')}>Cancel order</Button>}
            </div>
          )}
        </Card>
        <Card title="Measurements and instructions">
          {o.measurements.map((m: any) => <div className="line-item" key={m.name}><span>{m.name}</span><strong>{m.value}</strong></div>)}
          {!o.measurements.length && <p><small>No measurements noted.</small></p>}
          {o.instructions && <p style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{o.instructions}</p>}
          <p style={{ marginTop: 12 }}><small>{o.own_material ? "Customer's own cloth" : 'Cloth from the shop'}{o.material_note && `: ${o.material_note}`}{o.tailor && ` · Tailor: ${o.tailor}`}</small></p>
        </Card>
      </div>

      <Printable page="80mm"><StitchingDoc order={o} tailor={sheet === 'tailor'} /></Printable>

      {dialog === 'edit' && <OrderForm me={me} order={o} onClose={close} onSaved={() => { close(); reload(); }} />}
      {dialog === 'advance' && (
        <Modal title="Take an advance" about={`${rupees(o.total - o.advance)} left to pay`} onClose={close}
          onSubmit={() => run(async () => { await api(`/stitching/${id}/advance`, { amount: toPaise(amount), method }); close(); await reload(); }, 'Advance recorded')}
          footer={<><Button tone="soft" onClick={close}>Close</Button><Button type="submit" disabled={busy}>Save</Button></>}>
          <Field label="Amount ₹"><input autoFocus required type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Choice value={method} onChange={setMethod} options={METHODS} />
        </Modal>
      )}
      {dialog === 'deliver' && (
        <Modal title="Deliver and make the bill" onClose={close}
          onSubmit={() => quote.data && run(async () => {
            const bill = await api(`/stitching/${id}/deliver`, { requestKey, method });
            go(`bills/${bill.id}`);
          }, 'Delivered and billed')}
          footer={<><Button tone="soft" onClick={close}>Close</Button><Button type="submit" size="lg" disabled={busy || !quote.data}>Payment received, make bill</Button></>}>
          <Problem>{quote.error}</Problem>
          {quote.data && (
            <>
              <div className="pay-total"><small>Collect now</small><strong>{rupees(quote.data.due)}</strong>
                <small>Bill {rupees(quote.data.total)} less advance {rupees(quote.data.advance)}</small></div>
              {quote.data.due > 0 && <Choice value={method} onChange={setMethod} options={METHODS} />}
            </>
          )}
        </Modal>
      )}
      {dialog === 'cancel' && (
        <Modal title="Cancel this order?" about={o.advance ? `The advance of ${rupees(o.advance)} will be recorded as given back.` : undefined} onClose={close}
          onSubmit={() => run(async () => { await api(`/stitching/${id}/cancel`, { reason, method }); close(); await reload(); }, 'Order cancelled')}
          footer={<><Button tone="soft" onClick={close}>Keep order</Button><Button type="submit" tone="danger" disabled={busy}>Cancel order</Button></>}>
          <Field label="Why?"><input autoFocus required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {o.advance > 0 && <Field label="Advance given back by"><Choice value={method} onChange={setMethod} options={METHODS} /></Field>}
        </Modal>
      )}
    </>
  );
}
