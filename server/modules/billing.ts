import { createHash } from 'node:crypto';
import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, int, money, oneOf, ownerOnly, shopOf, text, uuid, type User } from './common.ts';
import { findOrCreateCustomer } from './customers.ts';
import { financialYear, priceLine, totalBill, type Line, type TaxRule } from './gst.ts';
import { recordSale } from './reports.ts';

export type DraftLine = {
  variantId: string | null;
  stitchingOrderId: string | null;
  description: string;
  hsnCode: string;
  quantity: number;
  unitPrice: number;
  cost: number;
};
export type PaymentInput = { method: 'cash' | 'upi' | 'card' | 'credit' | 'advance'; amount: number; reference: string };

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

async function productLines(tx: Tx, items: Item[]): Promise<DraftLine[]> {
  const lines: DraftLine[] = [];
  for (const item of items) {
    const [v] = await rows<any>(
      tx,
      `select v.id, v.price::int as price, v.cost::int as cost, v.size, v.colour, p.name, p.hsn_code
         from variant v join product p on p.id = v.product_id
        where v.id = $1 and v.active and p.active`,
      [item.variantId],
    );
    if (!v) throw new AppError('A product on this bill is no longer available', 404);
    lines.push({
      variantId: v.id,
      stitchingOrderId: null,
      description: [v.name, v.size, v.colour].filter(Boolean).join(' / '),
      hsnCode: v.hsn_code,
      quantity: item.quantity,
      unitPrice: v.price,
      cost: v.cost,
    });
  }
  return lines;
}

/** Applies discount and tax to lines. The single place bill money is calculated. */
export async function priceLines(tx: Tx, shop: any, drafts: DraftLine[], discountBp: number, placeOfSupply: string) {
  const rules = await rows<TaxRule>(
    tx,
    'select hsn_code, max_unit_value::int as max_unit_value, rate_bp from tax_rule',
  );
  const lines: (DraftLine & Line & { gross: number })[] = drafts.map((draft) => {
    try {
      const priced = priceLine(
        { unitPrice: draft.unitPrice, quantity: draft.quantity, hsnCode: draft.hsnCode },
        {
          charged: shop.gst_scheme === 'regular',
          pricesIncludeGst: shop.prices_include_gst,
          interState: placeOfSupply !== shop.state_code,
          discountBp,
          rules,
        },
      );
      return { ...draft, ...priced, gross: draft.unitPrice * draft.quantity };
    } catch (error) {
      throw new AppError(`${(error as Error).message}. Add it in Settings → Tax rates.`);
    }
  });
  return { lines, totals: totalBill(lines) };
}

function discountFor(shop: any, user: User, value: unknown): number {
  const discountBp = int(value ?? 0, 'Discount', 0, 10000);
  if (user.role !== 'owner' && discountBp > shop.cashier_discount_limit_bp) {
    throw new AppError(`You can give up to ${shop.cashier_discount_limit_bp / 100}% discount. Ask the owner for more.`, 403);
  }
  return discountBp;
}

/** Prices a cart for the on-screen total. */
export async function quote(tx: Tx, user: User, input: any, customerState?: string) {
  const shop = await shopOf(tx, user);
  const drafts = await productLines(tx, readItems(input.items));
  return priceLines(tx, shop, drafts, discountFor(shop, user, input.discountBp), customerState ?? shop.state_code);
}

function readPayments(value: unknown): PaymentInput[] {
  if (!Array.isArray(value)) throw new AppError('Add a payment');
  return value.map((p: any) => ({
    method: oneOf(p?.method, ['cash', 'upi', 'card', 'credit'] as const, 'payment method'),
    amount: int(p.amount, 'Payment amount', 1),
    reference: text(p.reference, 'Reference', { required: false, max: 60 }),
  }));
}

/** Returns the bill already saved for this request, if any. Holds a lock so a double press waits. */
async function alreadySaved(tx: Tx, requestKey: string, requestHash: string) {
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [requestKey]);
  const [done] = await rows<{ id: string; invoice_no: string; request_hash: string }>(
    tx, 'select id, invoice_no, request_hash from bill where request_key = $1', [requestKey],
  );
  if (done && done.request_hash !== requestHash) {
    throw new AppError(`This sale was already saved as ${done.invoice_no}. Check Bills before billing again.`, 409);
  }
  return done?.id;
}

export const hashRequest = (parts: unknown) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/** Saves a priced bill with its number, lines, payments, stock and daily totals. Must run in one transaction. */
export async function saveBill(
  tx: Tx,
  user: User,
  args: {
    shop: any;
    customer: { id: string; name: string; mobile: string; address: string; state_code: string };
    drafts: DraftLine[];
    discountBp: number;
    payments: PaymentInput[];
    requestKey: string;
    requestHash: string;
    now?: Date;
  },
) {
  const { shop, customer, payments, now = new Date() } = args;
  const { lines, totals } = await priceLines(tx, shop, args.drafts, args.discountBp, customer.state_code);

  const paid = payments.reduce((n, p) => n + p.amount, 0);
  if (paid !== totals.total) throw new AppError(`Payments must add up to ${money(totals.total)}`, 409);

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

  // Using a credit note reduces its balance. It must belong to the same customer.
  for (const p of payments.filter((p) => p.method === 'credit')) {
    const used = await rows(
      tx,
      `update return_note set credit_balance = credit_balance - $3
        where note_no = $1 and customer_id = $2 and credit_balance >= $3 returning id`,
      [p.reference, customer.id, p.amount],
    );
    if (!used.length) throw new AppError('That store credit is not available for this customer', 409);
  }

  const [bill] = await rows<{ id: string }>(
    tx,
    `insert into bill (boutique_id, invoice_no, financial_year, request_key, request_hash, customer_id,
       customer_snapshot, seller_snapshot, subtotal, discount, taxable, cgst, sgst, igst, round_off, total,
       created_by, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
    [
      user.boutiqueId, invoiceNo, fy, args.requestKey, args.requestHash, customer.id,
      JSON.stringify({ name: customer.name, mobile: customer.mobile, address: customer.address, stateCode: customer.state_code }),
      JSON.stringify({
        name: shop.name, address: shop.address, phone: shop.phone, gstin: shop.gstin,
        stateCode: shop.state_code, scheme: shop.gst_scheme, footer: shop.footer_note,
      }),
      totals.subtotal, totals.discount, totals.taxable, totals.cgst, totals.sgst, totals.igst,
      totals.roundOff, totals.total, user.id, now.toISOString(),
    ],
  );
  for (const [i, l] of lines.entries()) {
    await tx.query(
      `insert into bill_line (boutique_id, bill_id, line_no, variant_id, stitching_order_id, description, hsn_code,
         quantity, unit_price, cost, discount, taxable, rate_bp, cgst, sgst, igst, total)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [user.boutiqueId, bill.id, i + 1, l.variantId, l.stitchingOrderId, l.description, l.hsnCode, l.quantity,
        l.unitPrice, l.cost, l.discount, l.taxable, l.rateBp, l.cgst, l.sgst, l.igst, l.total],
    );
  }
  // Same order every time, so two transactions cannot deadlock on stock rows.
  const goods = lines.filter((l) => l.variantId).sort((a, b) => a.variantId!.localeCompare(b.variantId!));
  for (const l of goods) {
    await tx.query(
      `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reference_id, created_by)
       values ($1,$2,$3,'sale',$4,$5)`,
      [user.boutiqueId, l.variantId, -l.quantity, bill.id, user.id],
    );
  }
  for (const p of payments) {
    await tx.query(
      'insert into payment (boutique_id, bill_id, method, amount, reference, created_at) values ($1,$2,$3,$4,$5,$6)',
      [user.boutiqueId, bill.id, p.method, p.amount, p.reference, now.toISOString()],
    );
  }
  await recordSale(tx, bill.id, 1);
  return bill.id;
}

/** The counter sale. */
export async function completeBill(tx: Tx, user: User, input: any, now = new Date()) {
  const requestKey = uuid(input.requestKey, 'Request key');
  const requestHash = hashRequest([
    input.customer?.mobile, input.customer?.stateCode, input.items, input.discountBp ?? 0, input.payments,
  ]);
  const existing = await alreadySaved(tx, requestKey, requestHash);
  if (existing) return getBill(tx, existing);

  const shop = await shopOf(tx, user);
  const customer = await findOrCreateCustomer(tx, user, input.customer, shop.state_code);
  const id = await saveBill(tx, user, {
    shop,
    customer,
    drafts: await productLines(tx, readItems(input.items)),
    discountBp: discountFor(shop, user, input.discountBp),
    payments: readPayments(input.payments),
    requestKey,
    requestHash,
    now,
  });
  return getBill(tx, id);
}

export async function getBill(tx: Tx, id: string) {
  const [bill] = await rows<any>(
    tx,
    `select b.id, b.invoice_no, b.status, b.customer_id, b.customer_snapshot as customer, b.seller_snapshot as seller,
            b.subtotal::int, b.discount::int, b.taxable::int, b.cgst::int, b.sgst::int, b.igst::int,
            b.round_off::int, b.total::int, b.created_at, u.name as cashier
       from bill b join app_user u on u.id = b.created_by where b.id = $1`,
    [uuid(id, 'Bill')],
  );
  if (!bill) throw new AppError('Bill not found', 404);
  bill.lines = await rows(
    tx,
    `select l.id, l.variant_id, l.description, l.hsn_code, l.quantity, l.unit_price::int, l.discount::int,
            l.taxable::int, l.rate_bp, l.cgst::int, l.sgst::int, l.igst::int, l.total::int,
            coalesce((select sum(r.quantity) from return_line r where r.bill_line_id = l.id), 0)::int as returned
       from bill_line l where l.bill_id = $1 order by l.line_no`,
    [id],
  );
  // Refunds for returns are shown with the returns, not as bill payments.
  bill.payments = await rows(
    tx,
    `select direction, method, amount::int, reference from payment
      where bill_id = $1 and return_id is null order by direction, created_at`,
    [id],
  );
  bill.returns = await rows(
    tx,
    'select id, note_no, total::int, refund_method, created_at from return_note where bill_id = $1 order by created_at',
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
            b.customer_snapshot->>'name' as name, b.customer_snapshot->>'mobile' as mobile,
            exists (select 1 from return_note r where r.bill_id = b.id) as has_return
       from bill b ${where} order by b.created_at desc limit $1 offset $2`,
    params,
  );
}

export async function cancelBill(tx: Tx, user: User, id: string, reason: unknown) {
  ownerOnly(user);
  const why = text(reason, 'Reason');
  const [bill] = await rows<{ status: string }>(
    tx, 'select status from bill where id = $1 for update', [uuid(id, 'Bill')],
  );
  if (!bill) throw new AppError('Bill not found', 404);
  if (bill.status === 'cancelled') throw new AppError('This bill is already cancelled', 409);
  if ((await rows(tx, 'select 1 from return_note where bill_id = $1', [id])).length) {
    throw new AppError('Items from this bill were returned, so it cannot be cancelled', 409);
  }
  await tx.query(`update bill set status = 'cancelled' where id = $1`, [id]);
  await tx.query(
    `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reference_id, reason, created_by)
     select boutique_id, variant_id, quantity, 'cancel', bill_id, $2, $3 from bill_line
      where bill_id = $1 and variant_id is not null order by variant_id`,
    [id, why, user.id],
  );
  // Money goes back the way it came. Store credit is put back on its note.
  // A stitching advance stays with the stitching order.
  await tx.query(
    `update return_note r set credit_balance = r.credit_balance + p.amount
       from payment p, bill b
      where p.bill_id = $1 and p.method = 'credit' and p.direction = 'in' and b.id = p.bill_id
        and r.note_no = p.reference and r.customer_id = b.customer_id`,
    [id],
  );
  await tx.query(
    `insert into payment (boutique_id, bill_id, direction, method, amount)
     select boutique_id, bill_id, 'out', method, amount from payment
      where bill_id = $1 and direction = 'in' and method in ('cash', 'upi', 'card')`,
    [id],
  );
  await tx.query(`update stitching_order set status = 'ready', bill_id = null where bill_id = $1`, [id]);
  await recordSale(tx, id, -1); // after stock, matching the order used when billing
  await audit(tx, user, 'bill', id, 'cancel', { status: 'completed' }, { status: 'cancelled', reason: why });
}
