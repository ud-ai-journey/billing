// Products, variants, barcodes, stock and bulk import.
import ExcelJS from 'exceljs';
import { rows, type Tx } from '../db/db.ts';
import { AppError, audit, int, ownerOnly, shopOf, text, uuid, type User } from './common.ts';

export const PAGE = 60;

const SELECT = `select v.id, v.product_id, p.name, p.category, p.hsn_code, v.size, v.colour,
                       v.price::int as price, v.cost::int as cost, v.barcode, v.stock, v.reorder_level
                  from variant v join product p on p.id = v.product_id
                 where v.active and p.active`;

/** One page of products. An exact barcode wins; otherwise matches product name. */
export async function listVariants(tx: Tx, user: User, search = '', category = '', offset = 0, filter = '') {
  const hideCost = (list: any[]) => (user.role === 'owner' ? list : list.map((v) => ({ ...v, cost: undefined })));
  const q = search.trim();
  if (q) {
    const exact = await rows<any>(tx, `${SELECT} and v.barcode = $1`, [q]);
    if (exact.length) return hideCost(exact);
  }
  const params: unknown[] = [PAGE, Math.max(0, Math.floor(offset) || 0)];
  let where = filter === 'low' ? ' and v.stock <= v.reorder_level' : filter === 'out' ? ' and v.stock <= 0' : '';
  // Every typed word must appear in the name, in any order.
  for (const word of q.split(/\s+/).filter(Boolean).slice(0, 6)) {
    params.push(word.replace(/[\\%_]/g, '\\$&'));
    where += ` and p.name ilike '%' || $${params.length} || '%'`;
  }
  if (category) {
    params.push(category);
    where += ` and p.category = $${params.length}`;
  }
  return hideCost(
    await rows<any>(tx, `${SELECT}${where} order by p.name, p.id,
       array_position(array['XXS','XS','S','M','L','XL','XXL','2XL','3XL','4XL','5XL'], upper(v.size)),
       v.size, v.colour, v.id limit $1 offset $2`, params),
  );
}

export async function listCategories(tx: Tx) {
  return (await rows<{ category: string }>(tx, 'select distinct category from product where active order by category'))
    .map((r) => r.category);
}

async function move(tx: Tx, user: User, variantId: string, change: number, kind: string, reason: string) {
  await tx.query(
    `insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reason, created_by)
     values ($1,$2,$3,$4,$5,$6)`,
    [user.boutiqueId, variantId, change, kind, reason, user.id],
  );
}

async function addVariant(tx: Tx, user: User, productId: string, input: any) {
  const price = int(input.price, 'Selling price', 1);
  let barcode = text(input.barcode, 'Barcode', { required: false, max: 40 });
  if (barcode && !/^[\x21-\x7e]+$/.test(barcode)) throw new AppError('Barcode has unsupported characters');
  // Generate the next free number when no barcode was given.
  while (!barcode) {
    const [{ n }] = await rows<{ n: number }>(
      tx,
      'update boutique set next_barcode = next_barcode + 1 where id = $1 returning next_barcode - 1 as n',
      [user.boutiqueId],
    );
    const candidate = `20${String(n).padStart(6, '0')}`;
    if (!(await rows(tx, 'select 1 from variant where barcode = $1', [candidate])).length) barcode = candidate;
  }
  if ((await rows(tx, 'select 1 from variant where barcode = $1', [barcode])).length) {
    throw new AppError(`Barcode ${barcode} is already used`, 409);
  }
  const [v] = await rows<{ id: string }>(
    tx,
    `insert into variant (boutique_id, product_id, size, colour, price, cost, reorder_level, barcode)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [
      user.boutiqueId,
      productId,
      text(input.size, 'Size', { required: false, max: 30 }),
      text(input.colour, 'Colour', { required: false, max: 30 }),
      price,
      int(input.cost ?? 0, 'Cost price', 0),
      int(input.reorderLevel ?? 3, 'Low-stock level', 0, 100_000),
      barcode,
    ],
  );
  const quantity = int(input.quantity ?? 0, 'Quantity', 0, 100_000);
  if (quantity) await move(tx, user, v.id, quantity, 'receipt', 'Opening stock');
  return { id: v.id, barcode };
}

export async function createProduct(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  if (!Array.isArray(input.variants) || !input.variants.length) throw new AppError('Add at least one size or colour');
  if (input.variants.length > 100) throw new AppError('Add at most 100 sizes or colours at once');
  const [p] = await rows<{ id: string }>(
    tx,
    'insert into product (boutique_id, name, category, hsn_code) values ($1,$2,$3,$4) returning id',
    [user.boutiqueId, text(input.name, 'Product name'), text(input.category, 'Category', { max: 60 }),
      text(input.hsnCode, 'Tax group', { max: 8 })],
  );
  const variants = [];
  for (const v of input.variants) variants.push(await addVariant(tx, user, p.id, v));
  return { id: p.id, variants };
}

async function findVariant(tx: Tx, id: string) {
  const [v] = await rows<any>(tx, `${SELECT} and v.id = $1`, [uuid(id, 'Product')]);
  if (!v) throw new AppError('Product not found', 404);
  return v;
}

export async function updateVariant(tx: Tx, user: User, id: string, input: any) {
  ownerOnly(user);
  const before = await findVariant(tx, id);
  const after = {
    name: text(input.name ?? before.name, 'Product name'),
    category: text(input.category ?? before.category, 'Category', { max: 60 }),
    hsn_code: text(input.hsnCode ?? before.hsn_code, 'Tax group', { max: 8 }),
    size: text(input.size ?? before.size, 'Size', { required: false, max: 30 }),
    colour: text(input.colour ?? before.colour, 'Colour', { required: false, max: 30 }),
    price: int(input.price ?? before.price, 'Selling price', 1),
    cost: int(input.cost ?? before.cost, 'Cost price', 0),
    reorder_level: int(input.reorderLevel ?? before.reorder_level, 'Low-stock level', 0, 100_000),
  };
  await tx.query('update product set name=$2, category=$3, hsn_code=$4 where id=$1', [
    before.product_id, after.name, after.category, after.hsn_code,
  ]);
  await tx.query('update variant set size=$2, colour=$3, price=$4, cost=$5, reorder_level=$6 where id=$1', [
    id, after.size, after.colour, after.price, after.cost, after.reorder_level,
  ]);
  await audit(tx, user, 'variant', id, 'update', before, after);
}

/** Hides a variant from sale. Past bills and stock history stay. */
export async function deactivateVariant(tx: Tx, user: User, variantId: string) {
  ownerOnly(user);
  await findVariant(tx, variantId);
  await tx.query('update variant set active = false where id = $1', [variantId]);
  await audit(tx, user, 'variant', variantId, 'deactivate', { active: true }, { active: false });
}

export async function receiveStock(tx: Tx, user: User, input: any) {
  if (user.role !== 'owner' && !(await shopOf(tx, user)).cashier_can_receive_stock) {
    throw new AppError('Only the owner can add stock', 403);
  }
  const v = await findVariant(tx, input.variantId);
  const quantity = int(input.quantity, 'Quantity', 1, 100_000);
  await move(tx, user, v.id, quantity, 'receipt', text(input.note, 'Note', { required: false }));
}

/** Correct the count after checking the shelf, or write off damaged pieces. */
export async function adjustStock(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const id = uuid(input.variantId, 'Product');
  const [v] = await rows<{ stock: number }>(tx, 'select stock from variant where id = $1 and active for update', [id]);
  if (!v) throw new AppError('Product not found', 404);
  const reason = text(input.reason, 'Reason');
  const damaged = input.damaged !== undefined;
  const change = damaged
    ? -int(input.damaged, 'Damaged pieces', 1, 100_000)
    : int(input.counted, 'Counted quantity', 0, 1_000_000) - v.stock;
  if (!change) throw new AppError('The count already matches');
  await move(tx, user, id, change, damaged ? 'damaged' : 'adjustment', reason);
  await audit(tx, user, 'variant', id, 'stock', { stock: v.stock }, { stock: v.stock + change, reason });
}

export async function stockHistory(tx: Tx, user: User, variantId: string) {
  ownerOnly(user);
  return rows(
    tx,
    `select m.quantity_change, m.kind, m.reason, m.created_at, u.name as by, b.invoice_no
       from stock_movement m join app_user u on u.id = m.created_by
       left join bill b on b.id = m.reference_id
      where m.variant_id = $1 order by m.created_at desc, m.id desc limit 100`,
    [uuid(variantId, 'Product')],
  );
}

// ---- Bulk import from Excel ----

const COLUMNS = ['Product name', 'Category', 'Tax code (HSN)', 'Size', 'Colour', 'Selling price', 'Cost price', 'Stock', 'Barcode'];

export async function importTemplate(): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Products');
  sheet.columns = COLUMNS.map((header) => ({ header, width: 18 }));
  sheet.getRow(1).font = { bold: true };
  sheet.getColumn(3).numFmt = '@';
  sheet.getColumn(9).numFmt = '@';
  sheet.addRow(['Cotton Kurti (example, delete me)', 'Kurtis', '6204', 'M', 'Blue', 899, 500, 10, '']);
  return Buffer.from(await book.xlsx.writeBuffer());
}

type ImportRow = {
  name: string; category: string; hsn: string; size: string; colour: string;
  price: number; cost: number; quantity: number; barcode: string;
};

async function readSheet(base64: string): Promise<{ list: ImportRow[]; errors: string[] }> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Buffer.from(base64, 'base64') as any);
  } catch {
    throw new AppError('That file is not an Excel (.xlsx) file');
  }
  const sheet = book.worksheets[0];
  if (!sheet || String(sheet.getRow(1).getCell(1).text).trim() !== COLUMNS[0]) {
    throw new AppError('Use the template: the first column must be "Product name"');
  }
  if (sheet.rowCount > 5001) throw new AppError('Import up to 5,000 rows at a time');
  const list: ImportRow[] = [];
  const errors: string[] = [];
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const cell = (i: number) => String(row.getCell(i).text ?? '').trim();
    const name = cell(1);
    if (!name || name.includes('(example, delete me)')) return;
    const number = (i: number) => (cell(i) === '' ? 0 : Number(cell(i).replace(/[₹,]/g, '')));
    const price = number(6);
    const cost = number(7);
    const quantity = number(8);
    const problems = [
      !cell(2) && 'category is missing',
      !cell(3) && 'tax code is missing',
      !(price > 0) && 'selling price must be more than 0',
      !(cost >= 0) && 'cost price is not a number',
      !(Number.isInteger(quantity) && quantity >= 0) && 'stock must be a whole number',
    ].filter(Boolean);
    if (problems.length) errors.push(`Row ${line}: ${problems.join(', ')}`);
    else list.push({
      name, category: cell(2), hsn: cell(3), size: cell(4), colour: cell(5),
      price: Math.round(price * 100), cost: Math.round(cost * 100), quantity, barcode: cell(9),
    });
  });
  return { list, errors };
}

/** Checks the file; with apply=true saves everything, or nothing if any row is wrong. */
export async function importProducts(tx: Tx, user: User, input: any) {
  ownerOnly(user);
  const { list, errors } = await readSheet(String(input.file ?? ''));
  const result = {
    products: new Set(list.map((r) => r.name.toLowerCase())).size,
    items: list.length,
    stockAdded: list.reduce((n, r) => n + r.quantity, 0),
    errors: errors.slice(0, 50),
    saved: false,
  };
  if (!input.apply || errors.length) return result;
  const products = new Map<string, string>();
  for (const r of list) {
    const [existing] = r.barcode ? await rows<{ id: string }>(tx, 'select id from variant where barcode = $1', [r.barcode]) : [];
    if (existing) {
      // Known barcode: update the price and add the stock.
      await tx.query('update variant set price = $2, cost = $3, active = true where id = $1', [existing.id, r.price, r.cost]);
      if (r.quantity) await move(tx, user, existing.id, r.quantity, 'receipt', 'Excel import');
      continue;
    }
    const key = r.name.toLowerCase();
    let productId = products.get(key);
    if (!productId) {
      const [found] = await rows<{ id: string }>(tx, 'select id from product where lower(name) = $1 and active limit 1', [key]);
      productId = found?.id ?? (await rows<{ id: string }>(
        tx, 'insert into product (boutique_id, name, category, hsn_code) values ($1,$2,$3,$4) returning id',
        [user.boutiqueId, r.name.slice(0, 200), r.category.slice(0, 60), r.hsn.slice(0, 8)],
      ))[0].id;
      products.set(key, productId!);
    }
    await addVariant(tx, user, productId!, r);
  }
  result.saved = true;
  return result;
}
