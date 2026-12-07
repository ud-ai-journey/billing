import { rupees, type Me } from './api.ts';

export function Invoice({ bill, paper }: { bill: any; paper: Me['shop']['receipt_paper'] }) {
  const { seller, customer } = bill;
  const taxed = seller.scheme === 'regular';
  const interState = bill.igst > 0;

  // Tax summary per HSN and rate.
  const summary = new Map<string, { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const l of bill.lines) {
    const key = `${l.hsn_code}-${l.rate_bp}`;
    const row = summary.get(key) ?? { hsn: l.hsn_code, rate: l.rate_bp / 100, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    row.taxable += l.taxable;
    row.cgst += l.cgst;
    row.sgst += l.sgst;
    row.igst += l.igst;
    summary.set(key, row);
  }

  return (
    <div className={`invoice printable paper-${paper}`}>
      <style>{paper === '80mm' ? '@page { size: 80mm auto; margin: 3mm; }' : '@page { size: A4; margin: 12mm; }'}</style>
      <header>
        <h2>{seller.name}</h2>
        <div>{seller.address}</div>
        {seller.gstin && <div>GSTIN: {seller.gstin}</div>}
        <strong>{taxed ? 'TAX INVOICE' : seller.scheme === 'composition' ? 'BILL OF SUPPLY' : 'INVOICE'}</strong>
        {seller.scheme === 'composition' && (
          <div>Composition taxable person, not eligible to collect tax on supplies</div>
        )}
        {bill.status === 'cancelled' && <div className="cancelled">CANCELLED</div>}
      </header>
      <p>
        No: {bill.invoice_no}
        <br />
        Date: {new Date(bill.created_at).toLocaleString('en-IN')}
        <br />
        Customer: {customer.name} ({customer.mobile})
        <br />
        Place of supply: state {customer.stateCode}
      </p>
      <table>
        <thead>
          <tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr>
        </thead>
        <tbody>
          {bill.lines.map((l: any, i: number) => (
            <tr key={i}>
              <td>{l.description}<br /><small>HSN {l.hsn_code}</small></td>
              <td>{l.quantity}</td>
              <td>{rupees(l.unit_price)}</td>
              <td>{rupees(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="totals">
        {bill.discount > 0 && <><dt>Discount</dt><dd>{rupees(bill.discount)}</dd></>}
        {bill.round_off !== 0 && <><dt>Round off</dt><dd>{rupees(bill.round_off)}</dd></>}
        <dt><strong>Total</strong></dt><dd><strong>{rupees(bill.total)}</strong></dd>
        {bill.payments.map((p: any, i: number) => (
          <div className="contents" key={i}>
            <dt>{p.direction === 'out' ? 'Refunded' : 'Paid'} ({p.method.toUpperCase()})</dt>
            <dd>{rupees(p.amount)}</dd>
          </div>
        ))}
      </dl>
      {taxed && (
        <table className="tax">
          <thead>
            <tr>
              <th>HSN / rate</th><th>Taxable</th>
              {interState ? <th>IGST</th> : <><th>CGST</th><th>SGST</th></>}
            </tr>
          </thead>
          <tbody>
            {[...summary.values()].map((r) => (
              <tr key={`${r.hsn}-${r.rate}`}>
                <td>{r.hsn} @ {r.rate}%</td>
                <td>{rupees(r.taxable)}</td>
                {interState ? <td>{rupees(r.igst)}</td> : <><td>{rupees(r.cgst)}</td><td>{rupees(r.sgst)}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="thanks">Thank you!</p>
    </div>
  );
}
