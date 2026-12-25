import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, GSTIN, int, MODULES, oneOf, ownerOnly, shopOf, text, uuid, type User } from './common.ts';

const FIELDS = `name, address, phone, state_code, gstin, gst_scheme, prices_include_gst, invoice_prefix, footer_note,
  cashier_discount_limit_bp, cashier_can_return, cashier_can_stitch, cashier_can_receive_stock, return_days,
  receipt_paper, label_paper, logo, brand_color, licensed_modules, enabled_modules, stitching_hsn, rates_confirmed`;

export async function getSettings(tx: Tx, user: User) {
  const [shop] = await rows<any>(tx, `select ${FIELDS} from boutique where id = $1`, [user.boutiqueId]);
  const taxRules = await rows(
    tx,
    `select id, name, hsn_code, max_unit_value::int as max_unit_value, rate_bp from tax_rule
      order by hsn_code, max_unit_value nulls last`,
  );
  return { shop, taxRules };
}

export async function updateSettings(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const before = await shopOf(tx, user);
  const next = { ...before, ...input };
  const prefix = text(next.invoice_prefix, 'Invoice prefix', { max: 4 }).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(prefix)) throw new AppError('Invoice prefix: letters and numbers only');
  const state = text(next.state_code, 'State', { max: 2 });
  if (!/^\d{2}$/.test(state)) throw new AppError('Choose a state');
  const gstin = text(next.gstin, 'GSTIN', { required: false, max: 15 }).toUpperCase();
  if (gstin && !GSTIN.test(gstin)) throw new AppError('That GSTIN does not look right. It has 15 characters.');
  const colour = text(next.brand_color, 'Colour', { max: 7 });
  if (!/^#[0-9a-fA-F]{6}$/.test(colour)) throw new AppError('Choose a colour');
  const logo = text(next.logo, 'Logo', { required: false, max: 400_000 });
  if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw new AppError('The logo must be a PNG, JPG or WebP picture');
  if (!Array.isArray(next.enabled_modules)) throw new AppError('Invalid features');
  const enabled = MODULES.filter((m) => next.enabled_modules.includes(m));

  const values = {
    name: text(next.name, 'Shop name', { max: 100 }),
    address: text(next.address, 'Address', { required: false, max: 400 }),
    phone: text(next.phone, 'Phone', { required: false, max: 20 }),
    state_code: state,
    gstin,
    gst_scheme: oneOf(next.gst_scheme, ['regular', 'composition', 'none'] as const, 'GST type'),
    prices_include_gst: Boolean(next.prices_include_gst),
    invoice_prefix: prefix,
    footer_note: text(next.footer_note, 'Invoice message', { required: false, max: 200 }),
    cashier_discount_limit_bp: int(next.cashier_discount_limit_bp, 'Discount limit', 0, 10000),
    cashier_can_return: Boolean(next.cashier_can_return),
    cashier_can_stitch: Boolean(next.cashier_can_stitch),
    cashier_can_receive_stock: Boolean(next.cashier_can_receive_stock),
    return_days: int(next.return_days, 'Return days', 0, 365),
    receipt_paper: oneOf(next.receipt_paper, ['80mm', 'a4'] as const, 'invoice paper'),
    label_paper: oneOf(next.label_paper, ['50x30', '38x25', 'a4'] as const, 'label size'),
    logo,
    brand_color: colour,
    enabled_modules: JSON.stringify(enabled),
    stitching_hsn: text(next.stitching_hsn, 'Stitching tax code', { max: 8 }),
    rates_confirmed: Boolean(next.rates_confirmed),
  };
  const keys = Object.keys(values);
  await tx.query(
    `update boutique set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`,
    [user.boutiqueId, ...Object.values(values)],
  );
  const changed = keys.filter((k) => k !== 'logo' && JSON.stringify(before[k]) !== JSON.stringify((next as any)[k]));
  await audit(tx, user, 'boutique', user.boutiqueId, 'settings',
    Object.fromEntries(changed.map((k) => [k, before[k]])), Object.fromEntries(changed.map((k) => [k, (next as any)[k]])));
}

export async function addTaxRule(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const rule = {
    name: text(input.name, 'Name', { required: false, max: 60 }),
    hsn: text(input.hsnCode, 'HSN code', { max: 8 }),
    max: input.maxUnitValue === null ? null : int(input.maxUnitValue, 'Price limit', 1),
    rate: int(input.rateBp, 'Rate', 0, 10000),
  };
  const [row] = await rows<{ id: string }>(
    tx,
    'insert into tax_rule (boutique_id, name, hsn_code, max_unit_value, rate_bp) values ($1,$2,$3,$4,$5) returning id',
    [user.boutiqueId, rule.name, rule.hsn, rule.max, rule.rate],
  );
  await audit(tx, user, 'tax_rule', row.id, 'create', null, rule);
}

export async function deleteTaxRule(tx: Tx, user: User, id: string) {
  ownerOnly(user);
  const [before] = await rows(tx, 'delete from tax_rule where id = $1 returning *', [uuid(id, 'Rule')]);
  if (before) await audit(tx, user, 'tax_rule', id, 'delete', before, null);
}
