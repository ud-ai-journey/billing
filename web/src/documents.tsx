// Everything that goes on paper: invoice, credit note, stitching job sheet.
import { date, dateTime, rupees, stateName, type Me } from './lib.ts';

type Paper = Me['shop']['receipt_paper'];

function Head({ seller, logo, title }: { seller: any; logo?: string; title: string }) {
  return (
    <header>
      {logo && <img src={logo} alt="" />}
      <h3>{seller.name}</h3>
      {seller.address && <div>{seller.address}</div>}
      {seller.phone && <div>Phone: {seller.phone}</div>}
      {seller.gstin && <div>GSTIN: {seller.gstin} · {stateName(seller.stateCode)}</div>}
      <div className="kind">{title}</div>
    </header>
  );
}

export function InvoiceDoc({ bill, paper, logo }: { bill: any; paper: Paper; logo?: string }) {
  const { seller, customer } = bill;
  const taxed = seller.scheme === 'regular';
  const interState = bill.igst > 0;
  const summary = new Map<string, { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const l of bill.lines) {
    const key = `${l.hsn_code}-${l.rate_bp}`;
    const row = summary.get(key) ?? { hsn: l.hsn_code, rate: l.rate_bp / 100, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    row.taxable += l.taxable; row.cgst += l.cgst; row.sgst += l.sgst; row.igst += l.igst;
    summary.set(key, row);
  }
  const paidAs: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Store credit', advance: 'Advance already paid' };

  return (
    <article className={`doc p-${paper}`}>
      <Head seller={seller} logo={logo} title={taxed ? 'TAX INVOICE' : seller.scheme === 'composition' ? 'BILL OF SUPPLY' : 'INVOICE'} />
      {seller.scheme === 'composition' && <p style={{ textAlign: 'center' }}>Composition taxable person, not eligible to collect tax on supplies</p>}
      {bill.status === 'cancelled' && <div style={{ textAlign: 'center' }}><span className="stamp">CANCELLED</span></div>}
      <div className="meta">
        <div><strong>{bill.invoice_no}</strong><br />{dateTime(bill.created_at)}</div>
        <div>{customer.name}<br />{customer.mobile}{customer.address && <><br />{customer.address}</>}<br />Place of supply: {stateName(customer.stateCode)}</div>
      </div>
      <table>
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {bill.lines.map((l: any) => (
            <tr key={l.id}>
              <td>{l.description}<br /><small>HSN {l.hsn_code}{l.discount > 0 && ` · discount ${rupees(l.discount)}`}</small></td>
              <td className="num">{l.quantity}</td>
              <td className="num">{rupees(l.unit_price)}</td>
              <td className="num">{rupees(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="totals">
        {bill.discount > 0 && <><dt>You saved</dt><dd>{rupees(bill.discount)}</dd></>}
        {bill.round_off !== 0 && <><dt>Round off</dt><dd>{rupees(bill.round_off)}</dd></>}
        <dt><strong>Total</strong></dt><dd><strong>{rupees(bill.total)}</strong></dd>
        {bill.payments.map((p: any, i: number) => (
          <div style={{ display: 'contents' }} key={i}>
            <dt>{p.direction === 'out' ? 'Refunded' : 'Paid'}: {paidAs[p.method]}</dt>
            <dd>{rupees(p.amount)}</dd>
          </div>
        ))}
      </dl>
      {taxed && (
        <table>
          <thead>
            <tr><th>HSN @ rate</th><th className="num">Taxable</th>{interState ? <th className="num">IGST</th> : <><th className="num">CGST</th><th className="num">SGST</th></>}</tr>
          </thead>
          <tbody>
            {[...summary.values()].map((r) => (
              <tr key={`${r.hsn}-${r.rate}`}>
                <td>{r.hsn} @ {r.rate}%</td>
                <td className="num">{rupees(r.taxable)}</td>
                {interState ? <td className="num">{rupees(r.igst)}</td> : <><td className="num">{rupees(r.cgst)}</td><td className="num">{rupees(r.sgst)}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <footer>{seller.footer}<br /><small>Billed by {bill.cashier}</small></footer>
    </article>
  );
}

export function CreditNoteDoc({ note, paper, logo }: { note: any; paper: Paper; logo?: string }) {
  return (
    <article className={`doc p-${paper}`}>
      <Head seller={note.seller} logo={logo} title="CREDIT NOTE" />
      <div className="meta">
        <div><strong>{note.note_no}</strong><br />{dateTime(note.created_at)}</div>
        <div>{note.customer.name}<br />{note.customer.mobile}<br />Against {note.invoice_no} of {date(note.bill_date)}</div>
      </div>
      <table>
        <thead><tr><th>Item returned</th><th className="num">Qty</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {note.lines.map((l: any, i: number) => (
            <tr key={i}><td>{l.description}<br /><small>HSN {l.hsn_code}</small></td><td className="num">{l.quantity}</td><td className="num">{rupees(l.total)}</td></tr>
          ))}
        </tbody>
      </table>
      <dl className="totals">
        <dt>Taxable value</dt><dd>{rupees(note.taxable)}</dd>
        {note.igst ? <><dt>IGST</dt><dd>{rupees(note.igst)}</dd></> : <><dt>CGST + SGST</dt><dd>{rupees(note.cgst + note.sgst)}</dd></>}
        <dt><strong>{note.refund_method === 'credit' ? 'Store credit' : `Refunded (${note.refund_method.toUpperCase()})`}</strong></dt>
        <dd><strong>{rupees(note.total)}</strong></dd>
      </dl>
      <footer>Reason: {note.reason}{note.refund_method === 'credit' && <><br />Show this number on your next purchase to use the credit.</>}</footer>
    </article>
  );
}

/** tailor=true prints measurements for the workshop; otherwise the customer's receipt. */
export function StitchingDoc({ order, tailor }: { order: any; tailor: boolean }) {
  return (
    <article className="doc p-80mm">
      <header>
        <h3>{order.shop_name}</h3>
        {order.shop_phone && <div>Phone: {order.shop_phone}</div>}
        <div className="kind">{tailor ? 'TAILOR JOB SHEET' : 'STITCHING RECEIPT'}</div>
      </header>
      <div className="meta">
        <div><strong>{order.order_no}</strong><br />{date(order.created_at)}</div>
        <div>{order.name}{!tailor && <><br />{order.mobile}</>}<br />Ready by: <strong>{order.due_date ? date(order.due_date) : 'Not fixed'}</strong></div>
      </div>
      <p><strong>{order.garment_type}</strong> · {order.own_material ? "Customer's own material" : 'Material from shop'}</p>
      {order.material_note && <p>Material: {order.material_note}</p>}
      {order.measurements.length > 0 && (
        <table>
          <thead><tr><th>Measurement</th><th className="num">Value</th></tr></thead>
          <tbody>{order.measurements.map((m: any) => <tr key={m.name}><td>{m.name}</td><td className="num">{m.value}</td></tr>)}</tbody>
        </table>
      )}
      {order.instructions && <p style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}><strong>Instructions:</strong><br />{order.instructions}</p>}
      {order.extras.length > 0 && <p style={{ marginTop: 8 }}>Extras: {order.extras.map((e: any) => e.name).join(', ')}</p>}
      {tailor
        ? <footer>Tailor: {order.tailor || '________________'}</footer>
        : (
          <dl className="totals">
            <dt>Stitching and extras</dt><dd>{rupees(order.total)}</dd>
            <dt>Advance paid</dt><dd>{rupees(order.advance)}</dd>
            <dt><strong>To pay at delivery</strong></dt><dd><strong>{rupees(order.total - order.advance)}</strong></dd>
          </dl>
        )}
    </article>
  );
}
