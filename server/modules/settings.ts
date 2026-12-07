import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, int, ownerOnly, text, uuid, type User } from './common.ts';

export async function getSettings(tx: Tx, user: User) {
  const [shop] = await rows<any>(
    tx,
    `select name, address, state_code, gstin, gst_scheme, prices_include_gst, invoice_prefix,
            cashier_discount_limit_bp, receipt_paper, label_paper from boutique where id = $1`,
    [user.boutiqueId],
  );
  const taxRules = await rows(
    tx,
    `select id, hsn_code, max_unit_value::int as max_unit_value, rate_bp from tax_rule
      order by hsn_code, max_unit_value nulls last`,
  );
  return { shop, taxRules };
}

export async function updateSettings(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const { shop: before } = await getSettings(tx, user);
  const next = { ...before, ...input };
  const prefix = text(next.invoice_prefix, 'Invoice prefix', { max: 4 }).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(prefix)) throw new AppError('Invoice prefix: letters and numbers only');
  if (!['regular', 'composition', 'none'].includes(next.gst_scheme)) throw new AppError('Choose a GST scheme');
  if (!['80mm', 'a4'].includes(next.receipt_paper)) throw new AppError('Choose receipt paper');
  if (!['roll', 'a4'].includes(next.label_paper)) throw new AppError('Choose label paper');
  const state = text(next.state_code, 'State code', { max: 2 });
  if (!/^\d{2}$/.test(state)) throw new AppError('State code is two digits');
  await tx.query(
    `update boutique set name=$2, address=$3, state_code=$4, gstin=$5, gst_scheme=$6, prices_include_gst=$7,
       invoice_prefix=$8, cashier_discount_limit_bp=$9, receipt_paper=$10, label_paper=$11 where id=$1`,
    [
      user.boutiqueId,
      text(next.name, 'Business name'),
      text(next.address, 'Address', { required: false, max: 400 }),
      state,
      text(next.gstin, 'GSTIN', { required: false, max: 15 }).toUpperCase(),
      next.gst_scheme,
      Boolean(next.prices_include_gst),
      prefix,
      int(next.cashier_discount_limit_bp, 'Discount limit', 0, 10000),
      next.receipt_paper,
      next.label_paper,
    ],
  );
  await audit(tx, user, 'boutique', user.boutiqueId, 'settings', before, (await getSettings(tx, user)).shop);
}

export async function addTaxRule(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const rule = {
    hsn: text(input.hsnCode, 'HSN code', { max: 8 }),
    max: input.maxUnitValue === null ? null : int(input.maxUnitValue, 'Price limit', 1),
    rate: int(input.rateBp, 'Rate', 0, 10000),
  };
  const [row] = await rows<{ id: string }>(
    tx,
    `insert into tax_rule (boutique_id, hsn_code, max_unit_value, rate_bp) values ($1,$2,$3,$4) returning id`,
    [user.boutiqueId, rule.hsn, rule.max, rule.rate],
  );
  await audit(tx, user, 'tax_rule', row.id, 'create', null, rule);
}

export async function deleteTaxRule(tx: Tx, user: User, id: string) {
  ownerOnly(user);
  const [before] = await rows(tx, `delete from tax_rule where id = $1 returning *`, [uuid(id, 'Rule')]);
  if (before) await audit(tx, user, 'tax_rule', id, 'delete', before, null);
}
