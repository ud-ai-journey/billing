import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb, type Db } from '../server/db/db.ts';
import { financialYear, priceLine, type TaxContext } from '../server/modules/gst.ts';
import { createBoutique, DEMO_LOGINS } from '../server/seed.ts';

const ctx: TaxContext = {
  charged: true,
  pricesIncludeGst: true,
  interState: false,
  discountBp: 0,
  rules: [
    { hsn_code: '6204', max_unit_value: 250000, rate_bp: 500 },
    { hsn_code: '6204', max_unit_value: null, rate_bp: 1800 },
  ],
};

test('inclusive price splits into equal CGST and SGST without changing the total', () => {
  const line = priceLine({ unitPrice: 89900, quantity: 1, hsnCode: '6204' }, ctx);
  assert.equal(line.cgst, line.sgst);
  assert.equal(line.total, 89900);
  assert.equal(line.taxable + line.cgst + line.sgst, 89900);
});

test('price band, inter-state and non-charging shops', () => {
  assert.equal(priceLine({ unitPrice: 262500, quantity: 1, hsnCode: '6204' }, ctx).rateBp, 500);
  assert.equal(priceLine({ unitPrice: 280000, quantity: 1, hsnCode: '6204' }, ctx).rateBp, 1800);
  const inter = priceLine({ unitPrice: 89900, quantity: 1, hsnCode: '6204' }, { ...ctx, interState: true });
  assert.equal(inter.cgst, 0);
  assert.ok(inter.igst > 0);
  const composition = priceLine({ unitPrice: 89900, quantity: 2, hsnCode: '6204' }, { ...ctx, charged: false });
  assert.equal(composition.total, 179800);
  assert.equal(composition.cgst + composition.sgst + composition.igst, 0);
});

test('financial year changes on 1 April, India time', () => {
  assert.equal(financialYear(new Date('2027-03-31T18:29:00Z')), '26-27');
  assert.equal(financialYear(new Date('2027-03-31T18:30:00Z')), '27-28');
});

let db: Db;
let app: ReturnType<typeof createApp>;
const cookies: Record<string, string> = {};

async function call(who: string, path: string, body?: unknown) {
  const response = await app.request(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie: cookies[who] ?? '', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json()) as any, response };
}

before(async () => {
  db = await openDb(process.env.TEST_DATABASE_URL);
  app = createApp(db);
  await createBoutique(db, 'First');
  await createBoutique(db, 'Second', {
    owner: { username: 'other', password: 'demo-other-123' },
    cashier: { username: 'other-cashier', password: 'demo-other-123' },
  });
  for (const [who, login] of Object.entries({ ...DEMO_LOGINS, other: { username: 'other', password: 'demo-other-123' } })) {
    const { response } = await call(who, '/sign-in', login);
    cookies[who] = response.headers.get('set-cookie')!.split(';')[0];
  }
});

const customer = { mobile: '9876543210', name: 'Test Customer' };
const sale = (variantId: string, amount: number, extra = {}) => ({
  requestKey: crypto.randomUUID(),
  customer,
  items: [{ variantId, quantity: 2 }],
  payments: [{ method: 'cash', amount }],
  ...extra,
});

test('billing flow, permissions and boutique isolation', async () => {
  const product = { name: 'Kurti', category: 'Kurtis', hsnCode: '6204', variants: [{ size: 'M', price: 100000 }] };
  assert.equal((await call('cashier', '/products', product)).status, 403);
  const created = await call('owner', '/products', product);
  const variantId = created.data.variants[0].id;
  await call('owner', '/stock', { variantId, quantity: 5 });
  const stock = async () => (await call('owner', '/variants')).data[0].stock;
  const billCount = async () => (await call('owner', '/bills')).data.length;

  // A wrong payment saves nothing, not even the new customer.
  assert.equal((await call('cashier', '/bills', sale(variantId, 100))).status, 409);
  assert.equal(await billCount(), 0);
  assert.equal(await stock(), 5);
  assert.equal((await call('cashier', '/customers/search?mobile=987')).data.length, 0);

  // Cashier discount limit is 5%.
  assert.equal((await call('cashier', '/bills', sale(variantId, 180000, { discountBp: 1000 }))).status, 403);

  const request = sale(variantId, 200000);
  const first = await call('cashier', '/bills', request);
  assert.equal(first.status, 200);
  assert.match(first.data.invoice_no, /^INV\/\d\d-\d\d\/00001$/);
  const again = await call('cashier', '/bills', request);
  assert.equal(again.data.id, first.data.id);
  const edited = await call('cashier', '/bills', { ...request, items: [{ variantId, quantity: 1 }] });
  assert.equal(edited.status, 409);
  assert.equal(await billCount(), 1);
  assert.equal(await stock(), 3);

  // Later changes do not alter the saved invoice.
  const [saved] = (await call('cashier', '/customers/search?mobile=987')).data;
  await call('cashier', `/customers/${saved.id}`, { name: 'Renamed' });
  await call('owner', `/variants/${variantId}`, { price: 150000 });
  const old = (await call('cashier', `/bills/${first.data.id}`)).data;
  assert.equal(old.customer.name, 'Test Customer');
  assert.equal(old.total, 200000);
  assert.equal((await call('cashier', `/customers/${saved.id}`, { mobile: '9876500000' })).status, 403);

  // The second boutique sees and touches nothing.
  assert.deepEqual((await call('other', '/variants')).data, []);
  assert.deepEqual((await call('other', '/bills')).data, []);
  assert.equal((await call('other', `/bills/${first.data.id}`)).status, 404);
  assert.equal((await call('other', '/bills', sale(variantId, 300000))).status, 404);
  assert.equal((await call('other', '/stock', { variantId, quantity: 1 })).status, 404);

  assert.equal((await call('cashier', `/bills/${first.data.id}/cancel`, { reason: 'x' })).status, 403);
  assert.equal((await call('owner', `/bills/${first.data.id}/cancel`, { reason: 'Mistake' })).status, 200);
  assert.equal(await stock(), 5);
  assert.equal((await call('cashier', '/summary')).status, 403);
  assert.equal((await call('owner', '/summary')).data.sales, 0); // cancelled bills do not count
  assert.equal((await call('nobody', '/bills')).status, 401);

  // A customer from another state is charged IGST.
  const away = await call('cashier', '/bills', sale(variantId, 300000, {
    customer: { mobile: '9123456780', name: 'Visitor', stateCode: '29' },
  }));
  assert.equal(away.data.cgst + away.data.sgst, 0);
  assert.ok(away.data.igst > 0);

  const today = (await call('owner', '/summary')).data;
  assert.equal(today.sales, 300000);
  assert.equal(today.pieces, 2);
  assert.equal((await call('other', '/summary?from=2020-01-01&to=2023-01-01')).data.sales, 0);

  // Bills are found by mobile number, serial or full invoice number.
  for (const q of ['912345', '9123456780', '2', away.data.invoice_no]) {
    const found = (await call('owner', `/bills?q=${encodeURIComponent(q)}`)).data;
    assert.deepEqual(found.map((b: any) => b.id), [away.data.id], q);
  }

  // A barcode is found even when it is far beyond the first page.
  const many = Array.from({ length: 70 }, (_, i) => ({ size: String(100 + i), price: 1000 }));
  const big = await call('owner', '/products', { name: 'Zari Border', category: 'Trims', hsnCode: '5407', variants: many });
  const last = big.data.variants[69];
  assert.equal((await call('cashier', '/variants')).data.length, 60);
  assert.equal((await call('cashier', `/variants?q=${last.barcode}`)).data[0].id, last.id);
  assert.equal((await call('cashier', '/variants?q=border+zari&offset=60')).data.length, 10);

  // A removed product cannot be sold, but old bills remain.
  assert.equal((await call('cashier', `/variants/${variantId}/remove`, {})).status, 403);
  assert.equal((await call('owner', `/variants/${variantId}/remove`, {})).status, 200);
  assert.equal((await call('cashier', '/bills', sale(variantId, 300000))).status, 404);
  assert.equal((await call('owner', `/bills/${away.data.id}`)).status, 200);
});

test('many requests at the same moment stay consistent', async () => {
  const created = await call('owner', '/products', {
    name: 'Rush', category: 'Kurtis', hsnCode: '6204', variants: [{ price: 50000, quantity: 100 }],
  });
  const variantId = created.data.variants[0].id;
  const bill = { ...sale(variantId, 100000), customer: { mobile: '9555555555', name: 'Rush Buyer' } };

  // Twelve different bills for one new customer, plus the same bill pressed five times.
  const different = Array.from({ length: 12 }, () => call('cashier', '/bills', { ...bill, requestKey: crypto.randomUUID() }));
  const repeated = Array.from({ length: 5 }, () => call('cashier', '/bills', bill));
  const results = await Promise.all([...different, ...repeated]);
  assert.deepEqual([...new Set(results.map((r) => r.status))], [200]);

  const numbers = [...new Set(results.map((r) => Number(r.data.invoice_no.split('/')[2])))].sort((a, b) => a - b);
  assert.equal(numbers.length, 13);
  assert.equal(numbers[12] - numbers[0], 12, 'invoice numbers have no gaps');
  assert.equal((await call('owner', `/variants?q=${created.data.variants[0].barcode}`)).data[0].stock, 100 - 13 * 2);
  assert.equal((await call('owner', '/customers/search?mobile=9555555555')).data.length, 1);
});

test('the provider web API roles get no access', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('needs a real Postgres server');
  const { rows: open } = await db.query(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'insert')
             or not c.relrowsecurity)`,
  );
  assert.deepEqual(open, []);
});

after(() => db.close());
