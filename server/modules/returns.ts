// Returns and exchanges. An exchange is a return kept as store credit, then used on a new bill.
import { rows, type Tx } from '../db/db.ts';
import { AppError, int, needModule, oneOf, text, uuid, type User } from './common.ts';
import { financialYear } from './gst.ts';
import { recordReturn } from './reports.ts';

const PARTS = ['taxable', 'cgst', 'sgst', 'igst', 'total'] as const;

export async function createReturn(tx: Tx, user: User, input: any, now = new Date()) {
  const shop = await needModule(tx, user, 'returns');
  if (user.role !== 'owner' && !shop.cashier_can_return) throw new AppError('Ask the owner to process this return', 403);

  const requestKey = uuid(input.requestKey, 'Request key');
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [requestKey]);
  const [done] = await rows<{ id: string }>(tx, 'select id from return_note where request_key = $1', [requestKey]);
  if (done) return getReturn(tx, done.id);

  const billId = uuid(input.billId, 'Bill');
  // Locking the bill stops two returns of the same item at once.
  const [bill] = await rows<any>(
    tx, 'select id, status, customer_id, total::int as total, created_at from bill where id = $1 for update', [billId],
  );
  if (!bill) throw new AppError('Bill not found', 404);
  if (bill.status !== 'completed') throw new AppError('This bill was cancelled', 409);
  const age = Math.floor((now.getTime() - new Date(bill.created_at).getTime()) / 86_400_000);
  if (user.role !== 'owner' && shop.return_days > 0 && age > shop.return_days) {
    throw new AppError(`Returns are allowed within ${shop.return_days} days. Ask the owner.`, 403);
  }
  const reason = text(input.reason, 'Reason for return');
  const refundMethod = oneOf(input.refundMethod, ['cash', 'upi', 'card', 'credit'] as const, 'refund method');
  if (!Array.isArray(input.items) || !input.items.length) throw new AppError('Choose at least one item to return');

  const picked = new Map<string, { quantity: number; resalable: boolean }>();
  for (const item of input.items) {
    const id = uuid(item?.billLineId, 'Item');
    if (picked.has(id)) throw new AppError('An item was listed twice');
    picked.set(id, { quantity: int(item.quantity, 'Quantity', 1, 1000), resalable: item.resalable !== false });
  }

  const lines: any[] = [];
  for (const [billLineId, choice] of picked) {
    const [line] = await rows<any>(
      tx,
      `select l.variant_id, l.stitching_order_id, l.description, l.hsn_code, l.quantity, l.rate_bp,
              l.taxable::int, l.cgst::int, l.sgst::int, l.igst::int, l.total::int,
              coalesce(sum(r.quantity), 0)::int as r_quantity, coalesce(sum(r.taxable), 0)::int as r_taxable,
              coalesce(sum(r.cgst), 0)::int as r_cgst, coalesce(sum(r.sgst), 0)::int as r_sgst,
              coalesce(sum(r.igst), 0)::int as r_igst, coalesce(sum(r.total), 0)::int as r_total
         from bill_line l left join return_line r on r.bill_line_id = l.id
        where l.id = $1 and l.bill_id = $2 group by l.id`,
      [billLineId, billId],
    );
    if (!line) throw new AppError('That item is not on this bill', 404);
    if (line.stitching_order_id) throw new AppError('Stitching charges cannot be returned as goods');
    const after = line.r_quantity + choice.quantity;
    if (after > line.quantity) {
      throw new AppError(`Only ${line.quantity - line.r_quantity} of ${line.description} can still be returned`, 409);
    }
    // Share of the original amounts, so that returning everything adds up exactly.
    const amounts = Object.fromEntries(
      PARTS.map((k) => [k, Math.round((line[k] * after) / line.quantity) - line[`r_${k}`]]),
    ) as Record<(typeof PARTS)[number], number>;
    // Taxable value is what remains after tax, so each credit note adds up to the paisa.
    amounts.taxable = amounts.total - amounts.cgst - amounts.sgst - amounts.igst;
    lines.push({ ...line, ...amounts, billLineId, resalable: choice.resalable });
  }

  const sum = (k: (typeof PARTS)[number]) => lines.reduce((n, l) => n + l[k], 0);
  const [{ refunded }] = await rows<{ refunded: number }>(
    tx, 'select coalesce(sum(total), 0)::int as refunded from return_note where bill_id = $1', [billId],
  );
  // Whole rupees, never more than what was paid.
  const total = Math.min(Math.round(sum('total') / 100) * 100, bill.total - refunded);

  const fy = financialYear(now);
  const [{ last_number }] = await rows<{ last_number: number }>(
    tx,
    `insert into doc_counter (boutique_id, kind, financial_year, last_number) values ($1,'credit_note',$2,1)
     on conflict (boutique_id, kind, financial_year) do update set last_number = doc_counter.last_number + 1
     returning last_number`,
    [user.boutiqueId, fy],
  );
  const noteNo = `CN/${fy}/${String(last_number).padStart(5, '0')}`;

  const [note] = await rows<{ id: string }>(
    tx,
    `insert into return_note (boutique_id, note_no, request_key, bill_id, customer_id, reason, refund_method,
       taxable, cgst, sgst, igst, total, credit_balance, created_by, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
    [user.boutiqueId, noteNo, requestKey, billId, bill.customer_id, reason, refundMethod, sum('taxable'), sum('cgst'),
      sum('sgst'), sum('igst'), total, refundMethod === 'credit' ? total : 0, user.id, now.toISOString()],
  );
  for (const l of lines.sort((a, b) => String(a.variant_id).localeCompare(String(b.variant_id)))) {
    await tx.query(
      `insert into return_line (boutique_id, return_id, bill_line_id, variant_id, description, hsn_code, quantity,
         rate_bp, taxable, cgst, sgst, igst, total, resalable)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [user.boutiqueId, note.id, l.billLineId, l.variant_id, l.description, l.hsn_code, picked.get(l.billLineId)!.quantity,
        l.rate_bp, l.taxable, l.cgst, l.sgst, l.igst, l.total, l.resalable],
    );
    // Damaged goods are recorded but not put back on the shelf.
    if (l.resalable && l.variant_id) {
      await tx.query(
        `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reference_id, reason, created_by)
         values ($1,$2,$3,'return',$4,$5,$6)`,
        [user.boutiqueId, l.variant_id, picked.get(l.billLineId)!.quantity, note.id, reason, user.id],
      );
    }
  }
  if (refundMethod !== 'credit' && total > 0) {
    await tx.query(
      `insert into payment (boutique_id, bill_id, return_id, direction, method, amount, created_at)
       values ($1,$2,$3,'out',$4,$5,$6)`,
      [user.boutiqueId, billId, note.id, refundMethod, total, now.toISOString()],
    );
  }
  await recordReturn(tx, note.id);
  return getReturn(tx, note.id);
}

export async function getReturn(tx: Tx, id: string) {
  const [note] = await rows<any>(
    tx,
    `select r.id, r.note_no, r.bill_id, r.customer_id, r.reason, r.refund_method, r.taxable::int, r.cgst::int,
            r.sgst::int, r.igst::int, r.total::int, r.credit_balance::int, r.created_at,
            b.invoice_no, b.created_at as bill_date, b.customer_snapshot as customer, b.seller_snapshot as seller
       from return_note r join bill b on b.id = r.bill_id where r.id = $1`,
    [uuid(id, 'Return')],
  );
  if (!note) throw new AppError('Return not found', 404);
  note.lines = await rows(
    tx,
    'select description, hsn_code, quantity, rate_bp, total::int, resalable from return_line where return_id = $1',
    [id],
  );
  return note;
}

export async function listReturns(tx: Tx, offset = 0) {
  return rows(
    tx,
    `select r.id, r.note_no, r.total::int, r.refund_method, r.reason, r.created_at, r.credit_balance::int,
            b.invoice_no, b.customer_snapshot->>'name' as name
       from return_note r join bill b on b.id = r.bill_id order by r.created_at desc limit 50 offset $1`,
    [Math.max(0, Math.floor(offset) || 0)],
  );
}

/** Unused store credit for one customer. */
export async function customerCredit(tx: Tx, customerId: string) {
  return rows<{ note_no: string; balance: number }>(
    tx,
    `select note_no, credit_balance::int as balance from return_note
      where customer_id = $1 and credit_balance > 0 order by created_at`,
    [uuid(customerId, 'Customer')],
  );
}
