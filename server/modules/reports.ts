// Daily totals, the home page and downloadable reports. Days follow India time.
import ExcelJS from 'exceljs';
import { rows, type Tx } from '../db/db.ts';
import { AppError, isoDate, ownerOnly, type User } from './common.ts';

const IST = `at time zone 'Asia/Kolkata'`;
const dayOf = (column: string) => `(${column} ${IST})::date`;
/** Timestamp range covering whole India days $1..$2, so indexes on timestamps are used. */
const between = (column: string) =>
  `${column} >= ($1::date::timestamp ${IST}) and ${column} < (($2::date + 1)::timestamp ${IST})`;

/** Adds a bill to its day's totals (sign 1) or takes it out (sign -1). Call in the bill's transaction. */
export async function recordSale(tx: Tx, billId: string, sign: 1 | -1) {
  await tx.query(
    `insert into sales_day (boutique_id, day, bills, sales, pieces)
     select b.boutique_id, ${dayOf('b.created_at')}, $2::int, $2::int * b.total,
            $2::int * (select sum(quantity) from bill_line where bill_id = b.id)
       from bill b where b.id = $1
     on conflict (boutique_id, day) do update set bills = sales_day.bills + excluded.bills,
       sales = sales_day.sales + excluded.sales, pieces = sales_day.pieces + excluded.pieces`,
    [billId, sign],
  );
  await tx.query(
    `insert into sales_day_item (boutique_id, day, variant_id, description, quantity)
     select b.boutique_id, ${dayOf('b.created_at')}, l.variant_id, min(l.description), $2::int * sum(l.quantity)
       from bill_line l join bill b on b.id = l.bill_id where b.id = $1 and l.variant_id is not null
      group by 1, 2, 3
     on conflict (boutique_id, day, variant_id) do update set quantity = sales_day_item.quantity + excluded.quantity`,
    [billId, sign],
  );
}

export async function recordReturn(tx: Tx, returnId: string) {
  await tx.query(
    `insert into sales_day (boutique_id, day, bills, sales, pieces, returns)
     select boutique_id, ${dayOf('created_at')}, 0, 0, 0, total from return_note where id = $1
     on conflict (boutique_id, day) do update set returns = sales_day.returns + excluded.returns`,
    [returnId],
  );
}

export function today(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function range(from: unknown, to: unknown): [string, string] {
  const a = isoDate(from || today(), 'Start date');
  const b = isoDate(to || a, 'End date');
  if (a > b) throw new AppError('The start date is after the end date');
  if (Date.parse(b) - Date.parse(a) > 5 * 366 * 86_400_000) throw new AppError('Choose a period of five years or less');
  return [a, b];
}

export async function summary(tx: Tx, user: User, from?: string, to?: string) {
  ownerOnly(user);
  const period = range(from, to);
  const days = 'day between $1::date and $2::date';
  const [totals] = await rows<{ sales: number; bills: number; pieces: number; returns: number }>(
    tx,
    `select coalesce(sum(sales), 0)::float8 as sales, coalesce(sum(bills), 0)::int as bills,
            coalesce(sum(pieces), 0)::int as pieces, coalesce(sum(returns), 0)::float8 as returns
       from sales_day where ${days}`,
    period,
  );
  const series = await rows<{ day: string; sales: number }>(
    tx,
    `select to_char(day, 'YYYY-MM-DD') as day, (sales - returns)::float8 as sales from sales_day where ${days} order by day`,
    period,
  );
  const payments = await rows<{ method: string; amount: number }>(
    tx,
    `select method, sum(case when direction = 'in' then amount else -amount end)::float8 as amount from payment
      where ${between('created_at')} and method in ('cash', 'upi', 'card') group by method order by amount desc`,
    period,
  );
  const top = await rows<{ description: string; quantity: number }>(
    tx,
    `select min(description) as description, sum(quantity)::int as quantity from sales_day_item where ${days}
      group by variant_id having sum(quantity) > 0 order by quantity desc, description limit 5`,
    period,
  );
  const lowStock = await rows<{ id: string; description: string; stock: number }>(
    tx,
    `select v.id, concat_ws(' / ', p.name, nullif(v.size, ''), nullif(v.colour, '')) as description, v.stock
       from variant v join product p on p.id = v.product_id
      where v.active and p.active and v.stock <= v.reorder_level
      order by v.stock limit 6`,
  );
  const due = await rows(
    tx,
    `select o.id, o.order_no, o.garment_type, o.status, to_char(o.due_date, 'YYYY-MM-DD') as due_date, c.name
       from stitching_order o join customer c on c.id = o.customer_id
      where o.status not in ('delivered', 'cancelled') order by o.due_date nulls last limit 6`,
  );
  const [setup] = await rows<{ products: boolean; any_bill: boolean; cashiers: boolean }>(
    tx,
    `select exists (select 1 from variant) as products, exists (select 1 from bill) as any_bill,
            exists (select 1 from app_user where role = 'cashier') as cashiers`,
  );
  return { ...totals, series, payments, top, lowStock, due, setup };
}

// ---- Reports: every report is columns plus rows, shown on screen or saved as Excel ----

type Column = { key: string; label: string; type: 'text' | 'money' | 'number' | 'date' | 'datetime' };
type Report = { title: string; dated: boolean; columns: string; sql: string };

// columns: "key:Label:type, ..."
const REPORTS: Record<string, Report> = {
  sales: {
    title: 'Sales, bill by bill', dated: true,
    columns: 'invoice_no:Invoice,date:Date:datetime,name:Customer,mobile:Mobile,discount:Discount:money,taxable:Taxable:money,tax:GST:money,total:Total:money,status:Status',
    sql: `select invoice_no, created_at as date, customer_snapshot->>'name' as name, customer_snapshot->>'mobile' as mobile,
                 discount::float8, taxable::float8, (cgst + sgst + igst)::float8 as tax, total::float8, status
            from bill where ${between('created_at')} order by created_at`,
  },
  items: {
    title: 'What sold', dated: true,
    columns: 'description:Item,quantity:Pieces:number,total:Sales:money,cost:Cost:money,profit:Margin before tax:money',
    sql: `select l.description, sum(l.quantity)::int as quantity, sum(l.total)::float8 as total,
                 sum(l.cost * l.quantity)::float8 as cost,
                 case when sum(l.cost) = 0 then null else sum(l.taxable - l.cost * l.quantity)::float8 end as profit
            from bill_line l join bill b on b.id = l.bill_id
           where b.status = 'completed' and ${between('b.created_at')} group by l.description order by quantity desc`,
  },
  daily: {
    title: 'Day by day', dated: true,
    columns: 'date:Date:date,bills:Bills:number,pieces:Pieces:number,sales:Sales:money,returns:Returns:money,net:Net sales:money',
    sql: `select to_char(day, 'YYYY-MM-DD') as date, bills, pieces, sales::float8, returns::float8, (sales - returns)::float8 as net
            from sales_day where day between $1::date and $2::date order by day`,
  },
  gst: {
    title: 'GST summary by HSN', dated: true,
    columns: 'hsn_code:HSN,rate:Rate %:number,quantity:Quantity:number,taxable:Taxable value:money,cgst:CGST:money,sgst:SGST:money,igst:IGST:money,total:Total:money',
    // Sales less returns made in the same period.
    sql: `select hsn_code, (rate_bp / 100.0)::float8 as rate, sum(quantity)::int as quantity, sum(taxable)::float8 as taxable,
                 sum(cgst)::float8 as cgst, sum(sgst)::float8 as sgst, sum(igst)::float8 as igst, sum(total)::float8 as total
            from (
              select l.hsn_code, l.rate_bp, l.quantity, l.taxable, l.cgst, l.sgst, l.igst, l.total
                from bill_line l join bill b on b.id = l.bill_id
               where b.status = 'completed' and ${between('b.created_at')}
              union all
              select l.hsn_code, l.rate_bp, -l.quantity, -l.taxable, -l.cgst, -l.sgst, -l.igst, -l.total
                from return_line l join return_note r on r.id = l.return_id where ${between('r.created_at')}
            ) x group by hsn_code, rate_bp order by hsn_code, rate_bp`,
  },
  money: {
    title: 'Cash, UPI and card (day closing)', dated: true,
    columns: 'date:Date:date,method:Method,received:Received:money,refunded:Refunded:money,net:Net:money',
    sql: `select to_char(${dayOf('created_at')}, 'YYYY-MM-DD') as date, upper(method) as method,
                 coalesce(sum(amount) filter (where direction = 'in'), 0)::float8 as received,
                 coalesce(sum(amount) filter (where direction = 'out'), 0)::float8 as refunded,
                 sum(case when direction = 'in' then amount else -amount end)::float8 as net
            from payment where ${between('created_at')} and method in ('cash', 'upi', 'card')
           group by 1, 2 order by 1, 2`,
  },
  returns: {
    title: 'Returns', dated: true,
    columns: 'note_no:Credit note,date:Date:datetime,invoice_no:Invoice,name:Customer,reason:Reason,method:Refunded as,total:Amount:money',
    sql: `select r.note_no, r.created_at as date, b.invoice_no, b.customer_snapshot->>'name' as name, r.reason,
                 r.refund_method as method, r.total::float8
            from return_note r join bill b on b.id = r.bill_id where ${between('r.created_at')} order by r.created_at`,
  },
  stock: {
    title: 'Stock on hand', dated: false,
    columns: 'name:Product,category:Category,size:Size,colour:Colour,barcode:Barcode,stock:In stock:number,price:Price:money,value:Value at price:money',
    sql: `select p.name, p.category, v.size, v.colour, v.barcode, v.stock, v.price::float8,
                 (greatest(v.stock, 0) * v.price)::float8 as value
            from variant v join product p on p.id = v.product_id where v.active order by p.category, p.name, v.size`,
  },
  low: {
    title: 'Running low', dated: false,
    columns: 'name:Product,size:Size,colour:Colour,barcode:Barcode,stock:In stock:number,reorder_level:Low-stock level:number',
    sql: `select p.name, v.size, v.colour, v.barcode, v.stock, v.reorder_level
            from variant v join product p on p.id = v.product_id
           where v.active and v.stock <= v.reorder_level order by v.stock, p.name`,
  },
  movements: {
    title: 'Stock movements', dated: true,
    columns: 'date:Date:datetime,item:Item,kind:Type,quantity:Change:number,reason:Reason,by:By',
    sql: `select m.created_at as date, concat_ws(' / ', p.name, nullif(v.size, ''), nullif(v.colour, '')) as item, m.kind,
                 m.quantity_change as quantity, m.reason, u.name as by
            from stock_movement m join variant v on v.id = m.variant_id join product p on p.id = v.product_id
            join app_user u on u.id = m.created_by where ${between('m.created_at')} order by m.created_at`,
  },
  customers: {
    title: 'Customers', dated: false,
    columns: 'name:Name,mobile:Mobile,visits:Bills:number,spent:Total spent:money,last_visit:Last visit:datetime',
    sql: `select c.name, c.mobile, count(b.id)::int as visits, coalesce(sum(b.total), 0)::float8 as spent, max(b.created_at) as last_visit
            from customer c left join bill b on b.customer_id = c.id and b.status = 'completed'
           group by c.id order by spent desc`,
  },
  stitching: {
    title: 'Stitching orders', dated: true,
    columns: 'order_no:Order,date:Date:datetime,name:Customer,mobile:Mobile,garment_type:Garment,status:Status,due_date:Delivery:date,tailor:Tailor,total:Charges:money',
    sql: `select o.order_no, o.created_at as date, c.name, c.mobile, o.garment_type, replace(o.status, '_', ' ') as status,
                 to_char(o.due_date, 'YYYY-MM-DD') as due_date, o.tailor, o.total::float8
            from stitching_order o join customer c on c.id = o.customer_id where ${between('o.created_at')} order by o.created_at`,
  },
};

const LIMIT = 100_000;

export async function runReport(tx: Tx, user: User, name: string, from?: string, to?: string) {
  ownerOnly(user);
  const report = Object.hasOwn(REPORTS, name) ? REPORTS[name] : undefined;
  if (!report) throw new AppError('Report not found', 404);
  const period = range(from, to);
  const columns: Column[] = report.columns.split(',').map((c) => {
    const [key, label, type = 'text'] = c.split(':');
    return { key, label, type: type as Column['type'] };
  });
  const data = await rows<Record<string, any>>(tx, `${report.sql} limit ${LIMIT}`, report.dated ? period : []);
  const totals: Record<string, number> = {};
  for (const c of columns) {
    if (c.key === 'price' || (c.type !== 'money' && !['quantity', 'pieces', 'bills'].includes(c.key))) continue;
    // Cancelled bills are listed but not added up.
    totals[c.key] = data.reduce((n, r) => n + (r.status === 'cancelled' ? 0 : Number(r[c.key] ?? 0)), 0);
  }
  return { name, title: report.title, dated: report.dated, from: period[0], to: period[1], columns, rows: data, totals };
}

export async function excel(report: Awaited<ReturnType<typeof runReport>>, shopName: string): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(report.title.slice(0, 30).replace(/[\\/?*[\]:]/g, ' '));
  sheet.addRow([shopName]).font = { bold: true, size: 14 };
  sheet.addRow([report.dated ? `${report.title}: ${report.from} to ${report.to}` : report.title]);
  sheet.addRow([]);
  sheet.addRow(report.columns.map((c) => c.label)).font = { bold: true };
  // Text cells stay text, so a name beginning with "=" is never run as a formula.
  const value = (c: Column, v: any) => {
    if (v === null || v === undefined) return '';
    if (c.type === 'money') return Number(v) / 100;
    if (c.type === 'number') return Number(v);
    if (c.type === 'datetime') return new Date(new Date(v).getTime() + 5.5 * 3600_000);
    return String(v);
  };
  for (const row of report.rows) sheet.addRow(report.columns.map((c) => value(c, row[c.key])));
  if (Object.keys(report.totals).length) {
    sheet.addRow(report.columns.map((c, i) => (c.key in report.totals ? value(c, report.totals[c.key]) : i === 0 ? 'Total' : ''))).font = { bold: true };
  }
  report.columns.forEach((c, i) => {
    const column = sheet.getColumn(i + 1);
    column.width = c.type === 'text' ? 24 : 18;
    if (c.type === 'money') column.numFmt = '#,##0.00';
    if (c.type === 'datetime') column.numFmt = 'dd-mm-yyyy hh:mm';
  });
  return Buffer.from(await book.xlsx.writeBuffer());
}
