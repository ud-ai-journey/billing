// Fills a throwaway database with a large shop and times what the screens ask for.
// Usage: node scripts/load-test.ts <empty-or-previous-load-test-folder>
import { inBoutique, openDb, rows, type Tx } from '../server/db/db.ts';
import { completeBill, getBill, listBills } from '../server/modules/billing.ts';
import { listVariants } from '../server/modules/catalog.ts';
import { customerBills, listCustomers, searchCustomers } from '../server/modules/customers.ts';
import { runReport, summary } from '../server/modules/reports.ts';
import { createBoutique } from '../server/seed.ts';

const dir = process.argv[2];
if (!dir) throw new Error('Give a folder for the throwaway database');

const db = await openDb(dir);
if (!(await rows(db, 'select 1 from boutique')).length) {
  console.log('Loading data (a few minutes)…');
  const shop = await createBoutique(db, 'Load Test');
  const step = async (label: string, sql: string) => {
    const started = Date.now();
    await db.exec(sql.replaceAll(':shop', `'${shop.boutiqueId}'`).replaceAll(':user', `'${shop.owner.id}'`));
    console.log(`  ${label}: ${Math.round((Date.now() - started) / 1000)}s`);
  };
  await step('25,000 products', `
    insert into product (boutique_id, name, category, hsn_code)
    select :shop, (array['Silk','Cotton','Linen','Georgette','Chiffon'])[1 + n % 5] || ' '
             || (array['Saree','Kurti','Dress','Lehenga','Blouse'])[1 + (n / 5) % 5] || ' ' || n,
           (array['Sarees','Kurtis','Dresses','Lehengas','Blouses'])[1 + (n / 5) % 5], '5407'
      from generate_series(1, 25000) n`);
  await step('1 lakh variants', `
    insert into variant (boutique_id, product_id, size, price, barcode)
    select :shop, p.id, s, 99900, (30000000 + row_number() over ())::text
      from product p cross join unnest(array['S','M','L','XL']) s`);
  await step('opening stock', `
    insert into stock_movement (boutique_id, variant_id, quantity_change, kind, created_by)
    select :shop, id, 20, 'receipt', :user from variant`);
  await step('10 lakh customers', `
    insert into customer (boutique_id, mobile, name, state_code)
    select :shop, (7000000000 + n * 97)::text, 'Customer ' || n, '36' from generate_series(1, 1000000) n`);
  await step('5 lakh bills', `
    insert into bill (boutique_id, invoice_no, financial_year, request_key, request_hash, customer_id,
      customer_snapshot, seller_snapshot, subtotal, discount, taxable, cgst, sgst, igst, round_off, total,
      created_by, created_at)
    select :shop, 'OLD/' || c.n, '25-26', gen_random_uuid(), '', c.id,
           jsonb_build_object('name', c.name, 'mobile', c.mobile), '{}', 100000, 0, 95238, 2381, 2381, 0, 0, 100000,
           :user, now() - (c.n % 700) * interval '1 day'
      from (select id, name, mobile, row_number() over () as n from customer limit 500000) c`);
  await step('bill lines, payments, stock out', `
    create temp table v as select id, row_number() over () - 1 as n from variant;
    create index on v (n);
    create temp table b as select id, row_number() over () as n from bill;
    insert into bill_line (boutique_id, bill_id, line_no, variant_id, description, hsn_code, quantity,
      unit_price, discount, taxable, rate_bp, cgst, sgst, igst, total)
    select :shop, b.id, 1, v.id, 'Item ' || v.n, '5407', 1, 100000, 0, 95238, 500, 2381, 2381, 0, 100000
      from b join v on v.n = b.n % 100000;
    insert into payment (boutique_id, bill_id, method, amount) select :shop, id, 'upi', 100000 from bill;
    insert into stock_movement (boutique_id, variant_id, quantity_change, kind, reference_id, created_by)
    select :shop, variant_id, -quantity, 'sale', bill_id, :user from bill_line`);
  await step('daily totals', `
    insert into sales_day (boutique_id, day, bills, sales, pieces)
    select :shop, (created_at at time zone 'Asia/Kolkata')::date, count(*), sum(total), count(*) from bill group by 2;
    insert into sales_day_item (boutique_id, day, variant_id, description, quantity)
    select :shop, (b.created_at at time zone 'Asia/Kolkata')::date, l.variant_id, min(l.description), sum(l.quantity)
      from bill_line l join bill b on b.id = l.bill_id group by 2, 3`);
  await step('statistics', 'analyze');
}

const [owner] = await rows<any>(
  db, `select id, boutique_id as "boutiqueId", name, role from app_user where role = 'owner'`,
);
const [sample] = await inBoutique(db, owner.boutiqueId, (tx) =>
  rows<any>(tx, `select b.id, b.customer_id, b.invoice_no, c.mobile, v.id as variant, v.barcode
                   from bill b join customer c on c.id = b.customer_id
                   join bill_line l on l.bill_id = b.id join variant v on v.id = l.variant_id limit 1`),
);

async function time(label: string, work: (tx: Tx) => Promise<unknown>) {
  const started = performance.now();
  await inBoutique(db, owner.boutiqueId, work);
  console.log(`${label.padEnd(34)}${(performance.now() - started).toFixed(0).padStart(7)} ms`);
}

console.log('');
await time('Scan a barcode', (tx) => listVariants(tx, owner, sample.barcode));
await time('Search products by name', (tx) => listVariants(tx, owner, 'georgette lehenga 12'));
await time('Open the products list', (tx) => listVariants(tx, owner, ''));
await time('Find customer by mobile prefix', (tx) => searchCustomers(tx, sample.mobile.slice(0, 7)));
await time("A customer's previous orders", (tx) => customerBills(tx, sample.customer_id));
await time('Open the bills list', (tx) => listBills(tx, ''));
await time('Search bills by mobile', (tx) => listBills(tx, sample.mobile));
await time('Search bills by invoice number', (tx) => listBills(tx, sample.invoice_no));
await time('Open one invoice', (tx) => getBill(tx, sample.id));
await time('Open the customer list', (tx) => listCustomers(tx, ''));
await time('Day-by-day report, one year', (tx) => runReport(tx, owner, 'daily', '2026-01-01', '2026-12-31'));
await time('Save a new bill', (tx) =>
  completeBill(tx, owner, {
    requestKey: crypto.randomUUID(),
    customer: { mobile: sample.mobile, name: 'x' },
    items: [{ variantId: sample.variant, quantity: 1 }],
    payments: [{ method: 'cash', amount: 99900 }],
  }),
);
await time('Home page, today', (tx) => summary(tx, owner));
await time('Home page, one year', (tx) => summary(tx, owner, new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10), new Date().toISOString().slice(0, 10)));
await db.close();
