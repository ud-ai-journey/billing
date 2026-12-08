// Stitching and customisation orders.
import { rows, type Tx } from '../db/db.ts';
import { getBill, hashRequest, priceLines, saveBill, type PaymentInput } from './billing.ts';
import { AppError, audit, int, isoDate, money, needModule, oneOf, ownerOnly, shopOf, text, uuid, type User } from './common.ts';
import { findOrCreateCustomer } from './customers.ts';

export const STATUSES = ['received', 'in_progress', 'trial', 'ready', 'delivered', 'cancelled'] as const;

export const DEFAULT_TEMPLATES: Record<string, string[]> = {
  Blouse: ['Length', 'Bust', 'Waist', 'Shoulder', 'Sleeve length', 'Arm round', 'Front neck depth', 'Back neck depth'],
  Kurti: ['Length', 'Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve length'],
  'Dress / Frock': ['Full length', 'Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve length'],
  Lehenga: ['Waist', 'Hip', 'Length', 'Flare'],
  'Trousers / Salwar': ['Waist', 'Hip', 'Length', 'Thigh', 'Bottom opening'],
  Other: [],
};

async function allow(tx: Tx, user: User) {
  const shop = await needModule(tx, user, 'stitching');
  if (user.role !== 'owner' && !shop.cashier_can_stitch) throw new AppError('Ask the owner to handle stitching', 403);
  return shop;
}

export async function listTemplates(tx: Tx) {
  return rows<{ garment_type: string; fields: string[] }>(
    tx, 'select garment_type, fields from measurement_template order by garment_type',
  );
}

export async function saveTemplate(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const garment = text(input.garmentType, 'Garment name', { max: 60 });
  if (!Array.isArray(input.fields) || input.fields.length > 30) throw new AppError('Add up to 30 measurements');
  const fields = input.fields.map((f: unknown) => text(f, 'Measurement', { required: false, max: 40 })).filter(Boolean);
  await tx.query(
    `insert into measurement_template (boutique_id, garment_type, fields) values ($1,$2,$3)
     on conflict (boutique_id, garment_type) do update set fields = excluded.fields`,
    [user.boutiqueId, garment, JSON.stringify(fields)],
  );
}

function readDetails(input: any) {
  const list = (value: unknown, max: number) => (Array.isArray(value) ? value.slice(0, max) : []);
  const measurements = list(input.measurements, 40)
    .map((m: any) => ({ name: text(m?.name, 'Measurement', { required: false, max: 40 }), value: text(m?.value, 'Value', { required: false, max: 30 }) }))
    .filter((m) => m.name && m.value); // every measurement is optional
  const extras = list(input.extras, 20)
    .map((e: any) => ({ name: text(e?.name, 'Extra', { required: false, max: 60 }), charge: int(e?.charge ?? 0, 'Extra charge', 0) }))
    .filter((e) => e.name);
  const charge = int(input.charge, 'Stitching charge', 0);
  return {
    garment: text(input.garmentType, 'Garment', { max: 60 }),
    measurements,
    extras,
    charge,
    total: charge + extras.reduce((n, e) => n + e.charge, 0),
    instructions: text(input.instructions, 'Instructions', { required: false, max: 2000 }),
    ownMaterial: input.ownMaterial !== false,
    materialNote: text(input.materialNote, 'Material note', { required: false, max: 400 }),
    tailor: text(input.tailor, 'Tailor', { required: false, max: 80 }),
    dueDate: input.dueDate ? isoDate(input.dueDate, 'Delivery date') : null,
  };
}

async function addAdvance(tx: Tx, user: User, orderId: string, amount: number, method: unknown) {
  await tx.query(
    `insert into payment (boutique_id, stitching_order_id, method, amount) values ($1,$2,$3,$4)`,
    [user.boutiqueId, orderId, oneOf(method, ['cash', 'upi', 'card'] as const, 'payment method'), amount],
  );
}

export async function createOrder(tx: Tx, user: User, input: any) {
  const shop = await allow(tx, user);
  const customer = await findOrCreateCustomer(tx, user, input.customer, shop.state_code);
  const d = readDetails(input);
  const advance = int(input.advance ?? 0, 'Advance', 0);
  if (advance > d.total) throw new AppError('The advance is more than the total');
  const [{ n }] = await rows<{ n: number }>(
    tx, 'update boutique set next_stitch = next_stitch + 1 where id = $1 returning next_stitch - 1 as n', [user.boutiqueId],
  );
  const [order] = await rows<{ id: string }>(
    tx,
    `insert into stitching_order (boutique_id, order_no, customer_id, garment_type, measurements, instructions,
       own_material, material_note, tailor, charge, extras, total, due_date, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [user.boutiqueId, `ST-${String(n).padStart(5, '0')}`, customer.id, d.garment, JSON.stringify(d.measurements),
      d.instructions, d.ownMaterial, d.materialNote, d.tailor, d.charge, JSON.stringify(d.extras), d.total, d.dueDate, user.id],
  );
  if (advance) await addAdvance(tx, user, order.id, advance, input.advanceMethod);
  return getOrder(tx, order.id);
}

export async function getOrder(tx: Tx, id: string) {
  const [order] = await rows<any>(
    tx,
    `select o.id, o.order_no, o.customer_id, o.garment_type, o.status, o.measurements, o.instructions, o.own_material,
            o.material_note, o.tailor, o.charge::int, o.extras, o.total::int, to_char(o.due_date, 'YYYY-MM-DD') as due_date,
            o.bill_id, o.created_at, c.name, c.mobile, s.name as shop_name, s.phone as shop_phone,
            coalesce((select sum(case when direction = 'in' then amount else -amount end)
                        from payment p where p.stitching_order_id = o.id), 0)::int as advance
       from stitching_order o join customer c on c.id = o.customer_id join boutique s on s.id = o.boutique_id
      where o.id = $1`,
    [uuid(id, 'Order')],
  );
  if (!order) throw new AppError('Stitching order not found', 404);
  return order;
}

export async function listOrders(tx: Tx, filter = 'open', search = '') {
  const params: unknown[] = [];
  const where = [
    filter === 'open' ? `o.status not in ('delivered', 'cancelled')` : 'true',
  ];
  if (STATUSES.includes(filter as any)) {
    params.push(filter);
    where[0] = `o.status = $${params.length}`;
  }
  const q = search.trim();
  if (q) {
    params.push(q);
    where.push(`(o.order_no = upper($${params.length}) or c.mobile like $${params.length} || '%' or c.name ilike '%' || $${params.length} || '%')`);
  }
  return rows(
    tx,
    `select o.id, o.order_no, o.garment_type, o.status, o.total::int, to_char(o.due_date, 'YYYY-MM-DD') as due_date,
            o.tailor, c.name, c.mobile
       from stitching_order o join customer c on c.id = o.customer_id
      where ${where.join(' and ')}
      order by o.due_date asc nulls last, o.created_at desc limit 200`,
    params,
  );
}

async function openOrder(tx: Tx, id: string) {
  const [order] = await rows<any>(tx, 'select * from stitching_order where id = $1 for update', [uuid(id, 'Order')]);
  if (!order) throw new AppError('Stitching order not found', 404);
  if (order.status === 'delivered' || order.status === 'cancelled') {
    throw new AppError(`This order is already ${order.status}`, 409);
  }
  return order;
}

export async function updateOrder(tx: Tx, user: User, id: string, input: any) {
  await allow(tx, user);
  const before = await openOrder(tx, id);
  const d = readDetails(input);
  const { advance } = await getOrder(tx, id);
  if (d.total < advance) throw new AppError(`The total cannot be less than the advance of ${money(advance)}`);
  await tx.query(
    `update stitching_order set garment_type=$2, measurements=$3, instructions=$4, own_material=$5, material_note=$6,
       tailor=$7, charge=$8, extras=$9, total=$10, due_date=$11 where id=$1`,
    [id, d.garment, JSON.stringify(d.measurements), d.instructions, d.ownMaterial, d.materialNote, d.tailor, d.charge,
      JSON.stringify(d.extras), d.total, d.dueDate],
  );
  await audit(tx, user, 'stitching_order', id, 'update',
    { measurements: before.measurements, instructions: before.instructions, total: before.total },
    { measurements: d.measurements, instructions: d.instructions, total: d.total });
}

export async function setStatus(tx: Tx, user: User, id: string, status: unknown) {
  await allow(tx, user);
  const before = await openOrder(tx, id);
  const next = oneOf(status, ['received', 'in_progress', 'trial', 'ready'] as const, 'status');
  await tx.query('update stitching_order set status = $2 where id = $1', [id, next]);
  await audit(tx, user, 'stitching_order', id, 'status', { status: before.status }, { status: next });
}

export async function takeAdvance(tx: Tx, user: User, id: string, input: any) {
  await allow(tx, user);
  await openOrder(tx, id);
  const order = await getOrder(tx, id);
  const amount = int(input.amount, 'Amount', 1);
  if (order.advance + amount > order.total) throw new AppError(`Only ${money(order.total - order.advance)} is left to pay`);
  await addAdvance(tx, user, id, amount, input.method);
}

/** Cancels an order and records the advance handed back. */
export async function cancelOrder(tx: Tx, user: User, id: string, input: any) {
  ownerOnly(user);
  await openOrder(tx, id);
  const order = await getOrder(tx, id);
  const reason = text(input.reason, 'Reason');
  if (order.advance > 0) {
    await tx.query(
      `insert into payment (boutique_id, stitching_order_id, direction, method, amount) values ($1,$2,'out',$3,$4)`,
      [user.boutiqueId, id, oneOf(input.method, ['cash', 'upi', 'card'] as const, 'refund method'), order.advance],
    );
  }
  await tx.query(`update stitching_order set status = 'cancelled' where id = $1`, [id]);
  await audit(tx, user, 'stitching_order', id, 'cancel', { status: order.status }, { status: 'cancelled', reason });
}

/** Amount to collect on delivery, including tax. */
export async function deliveryQuote(tx: Tx, user: User, id: string) {
  const shop = await shopOf(tx, user);
  const order = await getOrder(tx, id);
  const [{ state_code }] = await rows<{ state_code: string }>(tx, 'select state_code from customer where id = $1', [order.customer_id]);
  const { totals } = await priceLines(tx, shop, [draft(order, shop)], 0, state_code);
  return { total: totals.total, advance: order.advance, due: totals.total - order.advance };
}

const draft = (order: any, shop: any) => ({
  variantId: null,
  stitchingOrderId: order.id as string,
  description: `Stitching: ${order.garment_type} (${order.order_no})`,
  hsnCode: shop.stitching_hsn as string,
  quantity: 1,
  unitPrice: order.total as number,
  cost: 0,
});

/** Hands over the garment: makes the tax invoice, using up the advance. */
export async function deliverOrder(tx: Tx, user: User, id: string, input: any) {
  const shop = await allow(tx, user);
  const requestKey = uuid(input.requestKey, 'Request key');
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [requestKey]);
  const [done] = await rows<{ id: string }>(tx, 'select id from bill where request_key = $1', [requestKey]);
  if (done) return getBill(tx, done.id);
  await openOrder(tx, id);
  const order = await getOrder(tx, id);
  const [customer] = await rows<any>(tx, 'select id, name, mobile, address, state_code from customer where id = $1', [order.customer_id]);
  const { due, total } = await deliveryQuote(tx, user, id);
  if (due < 0) throw new AppError('The advance is more than the bill. Cancel and refund the difference first.', 409);
  if (total <= 0) throw new AppError('This order has no charge to bill');
  const payments: PaymentInput[] = [];
  if (order.advance > 0) payments.push({ method: 'advance', amount: order.advance, reference: order.order_no });
  if (due > 0) payments.push({ method: oneOf(input.method, ['cash', 'upi', 'card'] as const, 'payment method'), amount: due, reference: '' });
  const billId = await saveBill(tx, user, {
    shop, customer, drafts: [draft(order, shop)], discountBp: 0, payments, requestKey,
    requestHash: hashRequest(['stitching', id]),
  });
  await tx.query(`update stitching_order set status = 'delivered', bill_id = $2 where id = $1`, [id, billId]);
  return getBill(tx, billId);
}
