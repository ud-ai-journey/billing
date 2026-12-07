import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, text, uuid, type User } from './common.ts';

export function mobileNumber(value: unknown): string {
  const digits = String(value ?? '').replace(/[\s-]/g, '').replace(/^(\+91|0)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) throw new AppError('Enter a valid 10-digit mobile number');
  return digits;
}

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
  const select = `select id, mobile, name, address, state_code from customer where mobile = $1`;
  const [existing] = await rows<Row>(tx, select, [mobile]);
  if (existing) return existing;
  const state = text(input.stateCode, 'State code', { required: false, max: 2 }) || defaultState;
  await tx.query(
    `insert into customer (boutique_id, mobile, name, address, state_code) values ($1,$2,$3,$4,$5) on conflict (boutique_id, mobile) do nothing`,
    [user.boutiqueId, mobile, text(input.name, 'Customer name'), text(input.address, 'Address', { required: false }), state],
  );
  return (await rows<Row>(tx, select, [mobile]))[0];
}

export async function updateCustomer(tx: Tx, user: User, id: string, input: any) {
  const [before] = await rows<any>(
    tx,
    `select mobile, name, email, address from customer where id = $1`,
    [uuid(id, 'Customer')],
  );
  if (!before) throw new AppError('Customer not found', 404);
  const after = {
    mobile: input.mobile === undefined ? before.mobile : mobileNumber(input.mobile),
    name: text(input.name ?? before.name, 'Name'),
    email: text(input.email ?? before.email, 'Email', { required: false }),
    address: text(input.address ?? before.address, 'Address', { required: false }),
  };
  if (after.mobile !== before.mobile) {
    if (user.role !== 'owner') throw new AppError('Only the owner can change a mobile number', 403);
    if ((await rows(tx, `select 1 from customer where mobile = $1`, [after.mobile])).length) {
      throw new AppError('Another customer already has this mobile number', 409);
    }
  }
  await tx.query(`update customer set mobile=$2, name=$3, email=$4, address=$5 where id=$1`, [
    id, after.mobile, after.name, after.email, after.address,
  ]);
  await audit(tx, user, 'customer', id, 'update', before, after);
}
