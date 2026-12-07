import { createHash } from 'node:crypto';
import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, int, ownerOnly, text, uuid, type User } from './common.ts';
import { findOrCreateCustomer } from './customers.ts';
import { recordSale } from './reports.ts';
import { financialYear, priceLine, totalBill, type TaxRule } from './gst.ts';

type Item = { variantId: string; quantity: number };

function readItems(value: unknown): Item[] {
  if (!Array.isArray(value) || !value.length) throw new AppError('The bill has no items');
  const merged = new Map<string, number>();
  for (const item of value) {
    const id = uuid(item?.variantId, 'Product');
    merged.set(id, (merged.get(id) ?? 0) + int(item.quantity, 'Quantity', 1, 1000));
  }
  return [...merged].map(([variantId, quantity]) => ({ variantId, quantity }));
}

/** Prices a cart from the database. Used both for the on-screen total and for saving. */
export async function quote(tx: Tx, user: User, input: any, customerState?: string) {
  const items = readItems(input.items);
  const [shop] = await rows<any>(tx, `select * from boutique where id = $1`, [user.boutiqueId]);
  const discountBp = int(input.discountBp ?? 0, 'Discount', 0, 10000);
  if (user.role !== 'owner' && discountBp > shop.cashier_discount_limit_bp) {
    throw new AppError(`Your discount limit is ${shop.cashier_discount_limit_bp / 100}%`, 403);
  }
  const rules = await rows<TaxRule>(
    tx,
    `select hsn_code, max_unit_value::int as max_unit_value, rate_bp from tax_rule`,
  );
  const placeOfSupply = customerState ?? shop.state_code;
  const lines = [];
  for (const item of items) {
    const [v] = await rows<any>(
      tx,
      `select v.id, v.price::int as price, v.size, v.colour, p.name, p.hsn_code
         from variant v join product p on p.id = v.product_id
        where v.id = $1 and v.active and p.active`,
      [item.variantId],
    );
    if (!v) throw new AppError('A product on this bill is no longer available', 404);
    let priced;
    try {
      priced = priceLine(
        { unitPrice: v.price, quantity: item.quantity, hsnCode: v.hsn_code },
        {
          charged: shop.gst_scheme === 'regular',
          pricesIncludeGst: shop.prices_include_gst,
          interState: placeOfSupply !== shop.state_code,
          discountBp,
          rules,
        },
      );
    } catch (error) {
      throw new AppError((error as Error).message);
    }
    lines.push({
      ...priced,
      variantId: v.id as string,
      description: [v.name, v.size, v.colour].filter(Boolean).join(' / '),
      hsnCode: v.hsn_code as string,
      quantity: item.quantity,
      unitPrice: v.price as number,
      gross: v.price * item.quantity,
    });
  }
  return { shop, placeOfSupply, lines, totals: totalBill(lines) };
}

/** Saves bill, payments and stock together. Must run inside one transaction. */
export async function completeBill(tx: Tx, user: User, input: any, now = new Date()) {
  const requestKey = uuid(input.requestKey, 'Request key');
  const requestHash = createHash('sha256')
    .update(JSON.stringify([input.customer?.mobile, input.customer?.stateCode, input.items, input.discountBp ?? 0, input.payments]))
    .digest('hex');
  // A double press arriving at the same moment waits here for the first to finish.
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [requestKey]);
  const [done] = await rows<{ id: string; invoice_no: string; request_hash: string }>(
    tx, `select id, invoice_no, request_hash from bill where request_key = $1`, [requestKey],
  );
  if (done) {
    if (done.request_hash !== requestHash) {
      throw new AppError(`This sale was already saved as ${done.invoice_no}. Check Bills before billing again.`, 409);
    }
    return getBill(tx, done.id);
  }

  const [{ state_code: shopState }] = await rows<{ state_code: string }>(
    tx, `select state_code from boutique where id = $1`, [user.boutiqueId],
  );
  const customer = await findOrCreateCustomer(tx, user, input.customer, shopState);
  const { shop, placeOfSupply, lines, totals } = await quote(tx, user, input, customer.state_code);

  if (!Array.isArray(input.payments)) throw new AppError('Add a payment');
  const payments = input.payments.map((p: any) => {
    if (!['cash', 'upi', 'card'].includes(p?.method)) throw new AppError('Choose cash, UPI or card');
    return {
      method: p.method as string,
      amount: int(p.amount, 'Payment amount', 1),
      reference: text(p.reference, 'Reference', { required: false, max: 60 }),
    };
  });
  const paid = payments.reduce((n: number, p: { amount: number }) => n + p.amount, 0);
  if (paid !== totals.total) {
    throw new AppError(`Payments must add up to ₹${(totals.total / 100).toFixed(2)}`, 409);
  }

  const fy = financialYear(now);
  const [{ last_number }] = await rows<{ last_number: number }>(
    tx,
    `insert into invoice_counter (boutique_id, financial_year, last_number) values ($1,$2,1)
     on conflict (boutique_id, financial_year) do update set last_number = invoice_counter.last_number + 1
     returning last_number`,
    [user.boutiqueId, fy],
  );
  const invoiceNo = `${shop.invoice_prefix}/${fy}/${String(last_number).padStart(5, '0')}`;
  if (invoiceNo.length > 16) throw new AppError('Invoice number is too long for GST. Shorten the invoice prefix in Settings.');
  const seller = {
    name: shop.name,
    address: shop.address,
    gstin: shop.gstin,
    stateCode: shop.state_code,
    scheme: shop.gst_scheme,
  };

  const [bill] = await rows<{ id: string }>(
    tx,
    `insert into bill (boutique_id, invoice_no, financial_year, request_key, request_hash, customer_id, customer_snapshot,
       seller_snapshot, subtotal, discount, taxable, cgst, sgst, igst, round_off, total, created_by, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
    [
      user.boutiqueId, invoiceNo, fy, requestKey, requestHash, customer.id,
      JSON.stringify({ name: customer.name, mobile: customer.mobile, address: customer.address, stateCode: placeOfSupply }),
      JSON.stringify(seller),
      totals.subtotal, totals.discount, totals.taxable, totals.cgst, totals.sgst, totals.igst,
      totals.roundOff, totals.total, user.id, now.toISOString(),
    ],
  );
  for (const [i, l] of lines.entries()) {
    await tx.query(
      `insert into bill_line (boutique_id, bill_id, line_no, variant_id, description, hsn_code, quantity,
         unit_price, discount, taxable, rate_bp, cgst, sgst, igst, total)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [user.boutiqueId, bill.id, i + 1, l.variantId, l.description, l.hsnCode, l.quantity, l.unitPrice,
        l.discount, l.taxable, l.rateBp, l.cgst, l.sgst, l.igst, l.total],
    );
  }
  // Same order every time, so two transactions cannot deadlock on stock rows.
  for (const l of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    await tx.query(
      `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reference_id, created_by)
       values ($1,$2,$3,'sale',$4,$5)`,
      [user.boutiqueId, l.variantId, -l.quantity, bill.id, user.id],
    );
  }
  for (const p of payments) {
    await tx.query(
      `insert into payment (boutique_id, bill_id, method, amount, reference) values ($1,$2,$3,$4,$5)`,
      [user.boutiqueId, bill.id, p.method, p.amount, p.reference],
    );
  }
  await recordSale(tx, bill.id, 1);
  return getBill(tx, bill.id);
}

export async function getBill(tx: Tx, id: string) {
  const [bill] = await rows<any>(
    tx,
    `select id, invoice_no, status, customer_snapshot as customer, seller_snapshot as seller,
            subtotal::int, discount::int, taxable::int, cgst::int, sgst::int, igst::int,
            round_off::int, total::int, created_at
       from bill where id = $1`,
    [uuid(id, 'Bill')],
  );
  if (!bill) throw new AppError('Bill not found', 404);
  bill.lines = await rows(
    tx,
    `select description, hsn_code, quantity, unit_price::int, discount::int, taxable::int, rate_bp,
            cgst::int, sgst::int, igst::int, total::int
       from bill_line where bill_id = $1 order by line_no`,
    [id],
  );
  bill.payments = await rows(
    tx,
    `select direction, method, amount::int, reference from payment where bill_id = $1 order by created_at`,
    [id],
  );
  return bill;
}

export const PAGE = 50;

/** Recent bills, or those matching a mobile number, bill serial ("123") or full invoice number. */
export async function listBills(tx: Tx, search = '', offset = 0) {
  const q = search.trim().toUpperCase();
  const params: unknown[] = [PAGE, Math.max(0, Math.floor(offset) || 0)];
  let where = '';
  if (/^[6-9]\d{5,9}$/.test(q)) {
    // A range, not LIKE, so the index is used.
    params.push(q);
    where = `where b.customer_id = any(array(select id from customer where mobile >= $3 and mobile < $3 || ':' limit 50))`;
  } else if (/^\d{1,6}$/.test(q)) {
    params.push(q.padStart(5, '0'));
    where = `where b.invoice_no = any(array(
      select s.invoice_prefix || '/' || c.financial_year || '/' || $3
        from invoice_counter c join boutique s on s.id = c.boutique_id))`;
  } else if (q) {
    params.push(q);
    where = 'where b.invoice_no = $3';
  }
  return rows(
    tx,
    `select b.id, b.invoice_no, b.status, b.total::int as total, b.created_at,
            b.customer_snapshot->>'name' as name, b.customer_snapshot->>'mobile' as mobile
       from bill b ${where} order by b.created_at desc limit $1 offset $2`,
    params,
  );
}

export async function cancelBill(tx: Tx, user: User, id: string, reason: unknown) {
  ownerOnly(user);
  const why = text(reason, 'Reason');
  const [bill] = await rows<{ status: string }>(
    tx, `select status from bill where id = $1 for update`, [uuid(id, 'Bill')],
  );
  if (!bill) throw new AppError('Bill not found', 404);
  if (bill.status === 'cancelled') throw new AppError('This bill is already cancelled', 409);
  await tx.query(`update bill set status = 'cancelled' where id = $1`, [id]);
  await tx.query(
    `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reference_id, reason, created_by)
     select boutique_id, variant_id, quantity, 'cancel', bill_id, $2, $3 from bill_line
      where bill_id = $1 order by variant_id`,
    [id, why, user.id],
  );
  await tx.query(
    `insert into payment (boutique_id, bill_id, direction, method, amount)
     select boutique_id, bill_id, 'out', method, amount from payment where bill_id = $1 and direction = 'in'`,
    [id],
  );
  await recordSale(tx, id, -1); // after stock, matching the order used when billing
  await audit(tx, user, 'bill', id, 'cancel', { status: 'completed' }, { status: 'cancelled', reason: why });
}
