import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, text, uuid, type User } from './common.ts';

export function mobileNumber(value: unknown): string {
  const digits = String(value ?? '').replace(/[\s-]/g, '').replace(/^(\+91|91(?=\d{10}$)|0)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) throw new AppError('Enter a valid 10-digit mobile number');
  return digits;
}

/** Suggestions while typing a mobile number. */
export async function searchCustomers(tx: Tx, prefix: string) {
  const digits = prefix.replace(/\D/g, '');
  if (digits.length < 3) return [];
  return rows(
    tx,
    `select id, mobile, name, email, address, state_code from customer
      where mobile >= $1 and mobile < $1 || ':' order by mobile limit 8`,
    [digits],
  );
}

/** The customer directory, with what each one has spent. */
export async function listCustomers(tx: Tx, search = '', offset = 0) {
  const q = search.trim();
  const params: unknown[] = [Math.max(0, Math.floor(offset) || 0)];
  let where = '';
  if (/^\d{3,10}$/.test(q)) {
    params.push(q);
    where = `where mobile >= $2 and mobile < $2 || ':'`;
  } else if (q) {
    params.push(q.replace(/[\\%_]/g, '\\$&'));
    where = `where name ilike '%' || $2 || '%'`;
  }
  return rows(
    tx,
    `select c.id, c.mobile, c.name, s.visits, s.spent, s.last_visit
       from (select * from customer ${where} order by created_at desc, id limit 50 offset $1) c
       cross join lateral (
         select count(*)::int as visits, coalesce(sum(total), 0)::float8 as spent, max(created_at) as last_visit
           from bill where customer_id = c.id and status = 'completed') s
      order by c.created_at desc, c.id`,
    params,
  );
}

export async function customerProfile(tx: Tx, id: string) {
  const [customer] = await rows<any>(
    tx,
    'select id, mobile, name, email, address, notes, state_code, created_at from customer where id = $1',
    [uuid(id, 'Customer')],
  );
  if (!customer) throw new AppError('Customer not found', 404);
  customer.bills = await customerBills(tx, id);
  const [stats] = await rows<{ visits: number; spent: number }>(
    tx,
    `select count(*)::int as visits, coalesce(sum(total), 0)::float8 as spent from bill
      where customer_id = $1 and status = 'completed'`,
    [id],
  );
  Object.assign(customer, stats);
  // Past measurements stay with each order and are never overwritten.
  customer.stitching = await rows(
    tx,
    `select id, order_no, garment_type, status, measurements, created_at from stitching_order
      where customer_id = $1 order by created_at desc limit 20`,
    [id],
  );
  const [credit] = await rows<{ credit: number }>(
    tx, 'select coalesce(sum(credit_balance), 0)::int as credit from return_note where customer_id = $1 and credit_balance > 0', [id],
  );
  customer.credit = credit.credit;
  return customer;
}

export async function customerBills(tx: Tx, customerId: string) {
  return rows(
    tx,
    `select id, invoice_no, total::int as total, status, created_at from bill
      where customer_id = $1 order by created_at desc limit 50`,
    [uuid(customerId, 'Customer')],
  );
}

/** Returns the existing customer for this mobile, or creates one. Never overwrites saved details. */
export async function findOrCreateCustomer(tx: Tx, user: User, input: any, defaultState: string) {
  const mobile = mobileNumber(input?.mobile);
  type Row = { id: string; mobile: string; name: string; address: string; state_code: string };
  const select = 'select id, mobile, name, address, state_code from customer where mobile = $1';
  const [existing] = await rows<Row>(tx, select, [mobile]);
  if (existing) return existing;
  const state = text(input.stateCode, 'State', { required: false, max: 2 }) || defaultState;
  await tx.query(
    `insert into customer (boutique_id, mobile, name, address, state_code) values ($1,$2,$3,$4,$5)
     on conflict (boutique_id, mobile) do nothing`,
    [user.boutiqueId, mobile, text(input.name, 'Customer name'), text(input.address, 'Address', { required: false }), state],
  );
  return (await rows<Row>(tx, select, [mobile]))[0];
}

export async function updateCustomer(tx: Tx, user: User, id: string, input: any) {
  const [before] = await rows<any>(
    tx,
    'select mobile, name, email, address, notes, state_code from customer where id = $1',
    [uuid(id, 'Customer')],
  );
  if (!before) throw new AppError('Customer not found', 404);
  const after = {
    mobile: input.mobile === undefined ? before.mobile : mobileNumber(input.mobile),
    name: text(input.name ?? before.name, 'Name'),
    email: text(input.email ?? before.email, 'Email', { required: false }),
    address: text(input.address ?? before.address, 'Address', { required: false, max: 400 }),
    notes: text(input.notes ?? before.notes, 'Notes', { required: false, max: 1000 }),
    state_code: text(input.state_code ?? before.state_code, 'State', { max: 2 }),
  };
  if (after.mobile !== before.mobile) {
    if (user.role !== 'owner') throw new AppError('Only the owner can change a mobile number', 403);
    if ((await rows(tx, 'select 1 from customer where mobile = $1', [after.mobile])).length) {
      throw new AppError('Another customer already has this mobile number', 409);
    }
  }
  await tx.query('update customer set mobile=$2, name=$3, email=$4, address=$5, notes=$6, state_code=$7 where id=$1', [
    id, after.mobile, after.name, after.email, after.address, after.notes, after.state_code,
  ]);
  await audit(tx, user, 'customer', id, 'update', before, after);
}
