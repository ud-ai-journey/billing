// Daily totals and the owner's home page. Days follow India time.
import { rows, type Tx } from '../db/db.ts';
import { AppError, ownerOnly, type User } from './common.ts';

const PERIODS: Record<string, string> = { today: 'day', week: 'week', month: 'month', year: 'year' };

/** Adds a bill to its day's totals (sign 1) or takes it out (sign -1). Call in the bill's transaction. */
export async function recordSale(tx: Tx, billId: string, sign: 1 | -1) {
  const day = `(b.created_at at time zone 'Asia/Kolkata')::date`;
  await tx.query(
    `insert into sales_day (boutique_id, day, bills, sales, pieces)
     select b.boutique_id, ${day}, $2::int, $2::int * b.total,
            $2::int * (select sum(quantity) from bill_line where bill_id = b.id)
       from bill b where b.id = $1
     on conflict (boutique_id, day) do update set bills = sales_day.bills + excluded.bills,
       sales = sales_day.sales + excluded.sales, pieces = sales_day.pieces + excluded.pieces`,
    [billId, sign],
  );
  await tx.query(
    `insert into sales_day_payment (boutique_id, day, method, amount)
     select b.boutique_id, ${day}, p.method, $2::int * sum(p.amount)
       from payment p join bill b on b.id = p.bill_id where b.id = $1 and p.direction = 'in'
      group by 1, 2, 3
     on conflict (boutique_id, day, method) do update set amount = sales_day_payment.amount + excluded.amount`,
    [billId, sign],
  );
  await tx.query(
    `insert into sales_day_item (boutique_id, day, variant_id, description, quantity)
     select b.boutique_id, ${day}, l.variant_id, min(l.description), $2::int * sum(l.quantity)
       from bill_line l join bill b on b.id = l.bill_id where b.id = $1
      group by 1, 2, 3
     on conflict (boutique_id, day, variant_id) do update set quantity = sales_day_item.quantity + excluded.quantity`,
    [billId, sign],
  );
}

export async function summary(tx: Tx, user: User, period = 'today') {
  ownerOnly(user);
  const unit = PERIODS[period];
  if (!unit) throw new AppError('Choose a period');
  const since = `day >= date_trunc('${unit}', now() at time zone 'Asia/Kolkata')::date`;

  const [totals] = await rows<{ sales: number; bills: number; pieces: number }>(
    tx,
    `select coalesce(sum(sales), 0)::float8 as sales, coalesce(sum(bills), 0)::int as bills,
            coalesce(sum(pieces), 0)::int as pieces from sales_day where ${since}`,
  );
  const payments = await rows<{ method: string; amount: number }>(
    tx,
    `select method, sum(amount)::float8 as amount from sales_day_payment where ${since}
      group by method having sum(amount) > 0 order by amount desc`,
  );
  const top = await rows<{ description: string; quantity: number }>(
    tx,
    `select min(description) as description, sum(quantity)::int as quantity from sales_day_item where ${since}
      group by variant_id having sum(quantity) > 0 order by quantity desc, description limit 5`,
  );
  const lowStock = await rows<{ description: string; stock: number }>(
    tx,
    `select concat_ws(' / ', p.name, nullif(v.size, ''), nullif(v.colour, '')) as description, v.stock
       from variant v join product p on p.id = v.product_id
      where v.active and p.active and v.stock <= 3
      order by v.stock limit 20`,
  );
  return { ...totals, payments, top, lowStock };
}
