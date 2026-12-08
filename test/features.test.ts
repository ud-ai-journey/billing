import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import ExcelJS from 'exceljs';
import { createApp } from '../server/app.ts';
import { openDb, type Db } from '../server/db/db.ts';

let db: Db;
let app: ReturnType<typeof createApp>;
const cookies: Record<string, string> = {};
// Unique names let this run against a shared Postgres test database.
const run = Date.now().toString(36);

async function call(who: string, path: string, body?: unknown) {
  const response = await app.request(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie: cookies[who] ?? '', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = response.headers.get('set-cookie');
  if (set) cookies[who] = set.split(';')[0];
  const type = response.headers.get('content-type') ?? '';
  return {
    status: response.status,
    data: type.includes('json') ? ((await response.json()) as any) : Buffer.from(await response.arrayBuffer()),
  };
}
const ok = async (who: string, path: string, body?: unknown) => {
  const r = await call(who, path, body);
  assert.equal(r.status, 200, `${path}: ${r.data?.error}`);
  return r.data;
};
const key = () => crypto.randomUUID();
const owner = `own-${run}`;
const cashier = `cash-${run}`;
let recoveryCode = '';
let saree = '';
let kurti = '';

before(async () => {
  db = await openDb(process.env.TEST_FEATURES_URL);
  app = createApp(db);
  assert.equal((await ok('anon', '/status')).needsSetup, true);
  recoveryCode = (await ok('owner', '/setup', {
    shopName: 'Feature Shop', ownerName: 'Asha', username: owner, password: 'demo-owner-123', stateCode: '36',
  })).recoveryCode;
  assert.equal((await call('anon', '/setup', { shopName: 'x', ownerName: 'x', username: 'zzz', password: '12345678' })).status, 403);
  await ok('owner', '/users', { name: 'Ravi', username: cashier, password: 'demo-cash-123', role: 'cashier' });
  await ok('cashier', '/sign-in', { username: cashier, password: 'demo-cash-123' });
  const made = await ok('owner', '/products', {
    name: 'Silk Saree', category: 'Sarees', hsnCode: '5407', variants: [{ price: 300000, cost: 200000, quantity: 10 }],
  });
  saree = made.variants[0].id;
  kurti = (await ok('owner', '/products', {
    name: 'Kurti', category: 'Kurtis', hsnCode: '6204', variants: [{ size: 'M', price: 99900, quantity: 10 }],
  })).variants[0].id;
});
after(() => db.close());

const stockOf = async (id: string) => (await ok('owner', '/variants')).find((v: any) => v.id === id).stock;
const buyer = { mobile: '9812345678', name: 'Meena' };
const sell = (items: any[], payments: any[], extra = {}) =>
  ok('cashier', '/bills', { requestKey: key(), customer: buyer, items, payments, ...extra });

test('returns: partial then full, damaged goods, store credit and exchange', async () => {
  const bill = await sell([{ variantId: saree, quantity: 3 }], [{ method: 'cash', amount: 900000 }]);
  const line = bill.lines[0].id;
  const back = (quantity: number, refundMethod: string, resalable = true) =>
    call('cashier', '/returns', { requestKey: key(), billId: bill.id, reason: 'Colour', refundMethod, items: [{ billLineId: line, quantity, resalable }] });

  const first = (await back(1, 'credit')).data;
  assert.equal(first.total, 300000);
  assert.equal(await stockOf(saree), 8);
  const second = (await back(1, 'cash', false)).data; // damaged: money back, nothing on the shelf
  assert.equal(await stockOf(saree), 8);
  assert.equal(first.cgst + second.cgst, Math.round((bill.lines[0].cgst * 2) / 3));
  assert.equal((await back(2, 'cash')).status, 409);
  assert.equal((await call('owner', `/bills/${bill.id}/cancel`, { reason: 'x' })).status, 409);

  // Exchange: use the credit towards a kurti and pay nothing back in cash.
  const [credit] = await ok('cashier', `/customers/${bill.customer_id}/credit`);
  assert.equal(credit.balance, 300000);
  const tooMuch = await call('cashier', '/bills', {
    requestKey: key(), customer: { mobile: '9000011111', name: 'Other' }, items: [{ variantId: kurti, quantity: 1 }],
    payments: [{ method: 'credit', amount: 99900, reference: credit.note_no }],
  });
  assert.equal(tooMuch.status, 409, 'another customer cannot use it');
  const exchange = await sell([{ variantId: kurti, quantity: 1 }], [{ method: 'credit', amount: 99900, reference: credit.note_no }]);
  assert.equal((await ok('cashier', `/customers/${bill.customer_id}/credit`))[0].balance, 300000 - 99900);
  await ok('owner', `/bills/${exchange.id}/cancel`, { reason: 'Wrong size' });
  assert.equal((await ok('cashier', `/customers/${bill.customer_id}/credit`))[0].balance, 300000);
});

test('every credit note adds up to the paisa, and full return equals the bill line', async () => {
  const bill = await sell([{ variantId: kurti, quantity: 2 }], [{ method: 'cash', amount: 199800 }]);
  const sum = { taxable: 0, cgst: 0, total: 0 };
  for (let i = 0; i < 2; i++) {
    const note = await ok('owner', '/returns', {
      requestKey: key(), billId: bill.id, reason: 'x', refundMethod: 'cash', items: [{ billLineId: bill.lines[0].id, quantity: 1 }],
    });
    assert.equal(note.taxable + note.cgst + note.sgst + note.igst, note.total);
    sum.taxable += note.taxable; sum.cgst += note.cgst; sum.total += note.total;
  }
  assert.deepEqual(sum, { taxable: bill.lines[0].taxable, cgst: bill.lines[0].cgst, total: bill.lines[0].total });
});

test('stitching: advance, status, delivery bill and cash totals', async () => {
  const money = async () => {
    const s = await ok('owner', '/summary');
    return s.payments.find((p: any) => p.method === 'upi')?.amount ?? 0;
  };
  const before = await money();
  const order = await ok('cashier', '/stitching', {
    customer: buyer, garmentType: 'Blouse', charge: 80000, extras: [{ name: 'Lining', charge: 20000 }],
    measurements: [{ name: 'Bust', value: '36' }, { name: 'Waist', value: '' }], advance: 40000, advanceMethod: 'upi',
    instructions: 'Deep back neck', dueDate: '2027-01-15',
  });
  assert.equal(order.total, 100000);
  assert.equal(order.measurements.length, 1, 'blank measurements are not stored');
  assert.equal(await money(), before + 40000);
  await ok('cashier', `/stitching/${order.id}/status`, { status: 'ready' });
  assert.equal((await call('cashier', `/stitching/${order.id}/advance`, { amount: 999999, method: 'cash' })).status, 400);
  const quote = await ok('cashier', `/stitching/${order.id}/delivery`);
  assert.deepEqual(quote, { total: 100000, advance: 40000, due: 60000 });
  const request = { requestKey: key(), method: 'upi' };
  const bill = await ok('cashier', `/stitching/${order.id}/deliver`, request);
  assert.equal((await ok('cashier', `/stitching/${order.id}/deliver`, request)).id, bill.id);
  assert.equal(await money(), before + 100000, 'the advance is not counted twice');
  assert.equal((await ok('cashier', `/stitching/${order.id}`)).status, 'delivered');
  await ok('owner', `/bills/${bill.id}/cancel`, { reason: 'Redo' });
  assert.equal((await ok('cashier', `/stitching/${order.id}`)).status, 'ready');
});

test('stock adjustments keep a history', async () => {
  const before = await stockOf(kurti);
  assert.equal((await call('cashier', '/stock/adjust', { variantId: kurti, counted: 1, reason: 'x' })).status, 403);
  await ok('owner', '/stock/adjust', { variantId: kurti, counted: 7, reason: 'Shelf count' });
  await ok('owner', '/stock/adjust', { variantId: kurti, damaged: 2, reason: 'Stain' });
  assert.equal(await stockOf(kurti), 5);
  const history = await ok('owner', `/variants/${kurti}/history`);
  assert.equal(history[0].kind, 'damaged');
  assert.equal(history[1].quantity_change, 7 - before);
});

test('Excel import is all or nothing, and every report downloads', async () => {
  const sheetWith = async (price: unknown) => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await ok('owner', '/import/template')) as any);
    book.worksheets[0].addRow(['Linen Saree', 'Sarees', '5407', '', 'Grey', 1500, 900, 4, '']);
    book.worksheets[0].addRow(['=HYPERLINK("x")', 'Odd', '5407', '', '', price, 0, 1, '']);
    return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
  };
  const bad = await ok('owner', '/import', { file: await sheetWith('abc'), apply: true });
  assert.equal(bad.saved, false);
  assert.equal(bad.errors.length, 1);
  assert.equal((await ok('owner', '/variants?q=Linen')).length, 0);
  assert.equal((await ok('owner', '/import', { file: await sheetWith(10), apply: true })).saved, true);
  assert.equal((await ok('owner', '/variants?q=Linen'))[0].stock, 4);

  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  for (const name of ['sales', 'items', 'daily', 'gst', 'money', 'returns', 'stock', 'low', 'movements', 'customers', 'stitching']) {
    const report = await ok('owner', `/reports/${name}?from=${today}&to=${today}`);
    assert.ok(report.columns.length, name);
    const file = await ok('owner', `/reports/${name}/excel?from=${today}&to=${today}`);
    assert.equal(file.subarray(0, 2).toString(), 'PK', name);
    assert.equal((await call('cashier', `/reports/${name}`)).status, 403);
  }
  // GST report agrees with the home page: sales less returns.
  const gst = await ok('owner', `/reports/gst?from=${today}&to=${today}`);
  const home = await ok('owner', '/summary');
  assert.ok(Math.abs(gst.totals.total - (home.sales - home.returns)) < 300, 'differs only by rupee rounding');
});

test('permissions, switched-off features, passwords and recovery', async () => {
  const settings = (await ok('owner', '/me')).shop;
  assert.equal((await call('owner', '/settings', { gstin: 'WRONG' })).status, 400);
  await ok('owner', '/settings', { ...settings, enabled_modules: ['labels'], cashier_can_receive_stock: false });
  assert.equal((await call('cashier', '/stitching', { customer: buyer, garmentType: 'Blouse', charge: 1 })).status, 403);
  assert.equal((await call('cashier', '/stock', { variantId: saree, quantity: 1 })).status, 403);
  assert.equal((await ok('cashier', '/variants'))[0].cost, undefined, 'cashiers never see cost prices');

  assert.equal((await call('anon', '/recover', { username: owner, code: '0000-0000-0000-0000', password: 'new-password-1' })).status, 401);
  await ok('anon', '/recover', { username: owner, code: recoveryCode.toLowerCase(), password: 'new-password-1' });
  assert.equal((await call('owner', '/me')).status, 401, 'old sessions end');
  await ok('owner', '/sign-in', { username: owner, password: 'new-password-1' });

  const ravi = (await ok('owner', '/users')).find((u: any) => u.username === cashier);
  await ok('owner', `/users/${ravi.id}`, { active: false });
  assert.equal((await call('cashier', '/me')).status, 401);
  assert.equal((await call('owner', '/admin/shops')).status, 404, 'no administrator screen offline');
});
