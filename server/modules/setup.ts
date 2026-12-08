// Creating a new boutique: used by the first-run screen, the online administrator and tests.
import { rows, type Tx } from '../db/db.ts';
import { hashPassword, hashRecovery, newPassword, recoveryCode } from './auth.ts';
import { AppError, GSTIN, text } from './common.ts';
import { DEFAULT_TEMPLATES } from './stitching.ts';

// Suggested starting rates. The shop's accountant must confirm them before real use.
export const SUGGESTED_TAX: [name: string, hsn: string, max: number | null, rate: number][] = [
  ['Sarees and fabric', '5407', null, 500],
  ['Ready-made garments (up to ₹2,500)', '6204', 250000, 500],
  ['Ready-made garments (above ₹2,500)', '6204', null, 1800],
  ['Imitation jewellery', '7117', null, 300],
  ['Bags and accessories', '4202', null, 1800],
  ['Stitching services', '9988', null, 500],
];

export async function createBoutique(tx: Tx, input: any) {
  const name = text(input.shopName, 'Shop name', { max: 100 });
  const username = text(input.username, 'Username', { max: 60 }).toLowerCase();
  if (!/^[a-z0-9._@-]{3,}$/.test(username)) throw new AppError('Username: at least 3 letters or numbers, no spaces');
  const password = newPassword(input.password);
  if ((await rows(tx, 'select 1 from app_user where username = $1', [username])).length) {
    throw new AppError('That username is taken', 409);
  }
  const state = text(input.stateCode, 'State', { required: false, max: 2 }) || '36';
  const gstin = text(input.gstin, 'GSTIN', { required: false, max: 15 }).toUpperCase();
  if (gstin && !GSTIN.test(gstin)) throw new AppError('That GSTIN does not look right. It has 15 characters. You can also leave it blank for now.');
  const code = recoveryCode();
  const [{ id }] = await rows<{ id: string }>(
    tx,
    `insert into boutique (name, address, phone, state_code, gstin, gst_scheme, recovery_hash)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [name, text(input.address, 'Address', { required: false, max: 400 }), text(input.phone, 'Phone', { required: false, max: 20 }),
      state, gstin, ['regular', 'composition', 'none'].includes(input.gstScheme) ? input.gstScheme : 'regular', hashRecovery(code)],
  );
  const [owner] = await rows<{ id: string }>(
    tx,
    `insert into app_user (boutique_id, username, name, password_hash, role) values ($1,$2,$3,$4,'owner') returning id`,
    [id, username, text(input.ownerName, 'Your name'), hashPassword(password)],
  );
  for (const [ruleName, hsn, max, rate] of SUGGESTED_TAX) {
    await tx.query('insert into tax_rule (boutique_id, name, hsn_code, max_unit_value, rate_bp) values ($1,$2,$3,$4,$5)', [
      id, ruleName, hsn, max, rate,
    ]);
  }
  for (const [garment, fields] of Object.entries(DEFAULT_TEMPLATES)) {
    await tx.query('insert into measurement_template (boutique_id, garment_type, fields) values ($1,$2,$3)', [
      id, garment, JSON.stringify(fields),
    ]);
  }
  return { boutiqueId: id, ownerId: owner.id, recoveryCode: code };
}
