// Products, variants, barcodes and stock.
import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, int, ownerOnly, text, uuid, type User } from './common.ts';

export const PAGE = 60;

/** One page of products. An exact barcode wins; otherwise matches product name. */
export async function listVariants(tx: Tx, search = '', category = '', offset = 0) {
  const q = search.trim();
  const select = `select v.id, v.product_id, p.name, p.category, p.hsn_code, v.size, v.colour,
                         v.price::int as price, v.barcode, v.stock
                    from variant v join product p on p.id = v.product_id
                   where v.active and p.active`;
  if (q) {
    const exact = await rows(tx, `${select} and v.barcode = $1`, [q]);
    if (exact.length) return exact;
  }
  const params: unknown[] = [PAGE, Math.max(0, Math.floor(offset) || 0)];
  let filter = '';
  // Every typed word must appear in the name, in any order.
  for (const word of q.split(/\s+/).filter(Boolean).slice(0, 6)) {
    params.push(word.replace(/[\\%_]/g, '\\$&'));
    filter += ` and p.name ilike '%' || $${params.length} || '%'`;
  }
  if (category) {
    params.push(category);
    filter += ` and p.category = $${params.length}`;
  }
  return rows(tx, `${select}${filter} order by p.name, p.id, v.size, v.colour, v.id limit $1 offset $2`, params);
}

export async function listCategories(tx: Tx) {
  return (await rows<{ category: string }>(tx, `select distinct category from product where active order by category`))
    .map((r) => r.category);
}

async function addVariant(tx: Tx, user: User, productId: string, input: any) {
  const price = int(input.price, 'Price', 1);
  let barcode = text(input.barcode, 'Barcode', { required: false, max: 40 });
  if (barcode && !/^[\x21-\x7e]+$/.test(barcode)) throw new AppError('Barcode has unsupported characters');
  // Generate the next free number when no manufacturer barcode was given.
  while (!barcode) {
    const [{ n }] = await rows<{ n: number }>(
      tx,
      `update boutique set next_barcode = next_barcode + 1 where id = $1 returning next_barcode - 1 as n`,
      [user.boutiqueId],
    );
    const candidate = `20${String(n).padStart(6, '0')}`;
    const taken = await rows(tx, `select 1 from variant where barcode = $1`, [candidate]);
    if (!taken.length) barcode = candidate;
  }
  if ((await rows(tx, `select 1 from variant where barcode = $1`, [barcode])).length) {
    throw new AppError(`Barcode ${barcode} is already used`, 409);
  }
  const [v] = await rows<{ id: string }>(
    tx,
    `insert into variant (boutique_id, product_id, size, colour, price, barcode)
     values ($1,$2,$3,$4,$5,$6) returning id`,
    [
      user.boutiqueId,
      productId,
      text(input.size, 'Size', { required: false, max: 30 }),
      text(input.colour, 'Colour', { required: false, max: 30 }),
      price,
      barcode,
    ],
  );
  return { id: v.id, barcode };
}

export async function createProduct(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  if (!Array.isArray(input.variants) || !input.variants.length) throw new AppError('Add at least one variant');
  const hsn = text(input.hsnCode, 'HSN code', { max: 8 });
  const [p] = await rows<{ id: string }>(
    tx,
    `insert into product (boutique_id, name, category, hsn_code) values ($1,$2,$3,$4) returning id`,
    [user.boutiqueId, text(input.name, 'Product name'), text(input.category, 'Category', { max: 60 }), hsn],
  );
  const variants = [];
  for (const v of input.variants) {
    const added = await addVariant(tx, user, p.id, v);
    if (v.quantity) await receiveStock(tx, user, { variantId: added.id, quantity: v.quantity });
    variants.push(added);
  }
  return { id: p.id, variants };
}

export async function changePrice(tx: Tx, user: User, variantId: string, price: unknown) {
  ownerOnly(user);
  const next = int(price, 'Price', 1);
  const [before] = await rows(tx, `select price::int as price from variant where id = $1`, [uuid(variantId, 'Variant')]);
  if (!before) throw new AppError('Product not found', 404);
  await tx.query(`update variant set price = $2 where id = $1`, [variantId, next]);
  await audit(tx, user, 'variant', variantId, 'price', before, { price: next });
}

/** Hides a variant from sale. Past bills and stock history stay. */
export async function deactivateVariant(tx: Tx, user: User, variantId: string) {
  ownerOnly(user);
  const found = await rows(tx, `update variant set active = false where id = $1 and active returning id`, [
    uuid(variantId, 'Variant'),
  ]);
  if (!found.length) throw new AppError('Product not found', 404);
  await audit(tx, user, 'variant', variantId, 'deactivate', { active: true }, { active: false });
}

export async function receiveStock(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const variantId = uuid(input.variantId, 'Variant');
  const quantity = int(input.quantity, 'Quantity', 1, 100_000);
  if (!(await rows(tx, `select 1 from variant where id = $1`, [variantId])).length) {
    throw new AppError('Product not found', 404);
  }
  await tx.query(
    `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reason, created_by)
     values ($1,$2,$3,'receipt',$4,$5)`,
    [user.boutiqueId, variantId, quantity, text(input.note, 'Note', { required: false }), user.id],
  );
}
