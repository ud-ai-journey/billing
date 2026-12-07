-- Money is whole paise. Rates are basis points (500 = 5%).

create table if not exists boutique (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  state_code text not null default '36',
  gstin text not null default '',
  gst_scheme text not null default 'regular' check (gst_scheme in ('regular', 'composition', 'none')),
  prices_include_gst boolean not null default true,
  invoice_prefix text not null default 'INV' check (invoice_prefix ~ '^[A-Z0-9]{1,4}$'),
  cashier_discount_limit_bp int not null default 500 check (cashier_discount_limit_bp between 0 and 10000),
  receipt_paper text not null default '80mm' check (receipt_paper in ('80mm', 'a4')),
  label_paper text not null default 'roll' check (label_paper in ('roll', 'a4')),
  next_barcode int not null default 1
);

create table if not exists app_user (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  username text not null unique,
  name text not null,
  password_hash text not null,
  role text not null check (role in ('owner', 'cashier')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists session (
  token_hash text primary key,
  user_id uuid not null references app_user,
  expires_at timestamptz not null
);

create table if not exists customer (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  mobile text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  name text not null,
  email text not null default '',
  address text not null default '',
  state_code text not null,
  created_at timestamptz not null default now(),
  unique (boutique_id, mobile)
);

create table if not exists tax_rule (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  hsn_code text not null,
  max_unit_value bigint,          -- null = no upper limit
  rate_bp int not null check (rate_bp between 0 and 10000),
  created_at timestamptz not null default now()
);

create table if not exists product (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  name text not null,
  category text not null,
  hsn_code text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists variant (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  product_id uuid not null references product,
  size text not null default '',
  colour text not null default '',
  price bigint not null check (price > 0),
  barcode text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (boutique_id, barcode)
);

create table if not exists stock_movement (
  id bigint generated always as identity primary key,
  boutique_id uuid not null references boutique,
  variant_id uuid not null references variant,
  quantity_change int not null check (quantity_change <> 0),
  kind text not null check (kind in ('receipt', 'sale', 'cancel', 'adjustment', 'return')),
  reference_id uuid,
  reason text not null default '',
  created_by uuid not null references app_user,
  created_at timestamptz not null default now()
);

create table if not exists invoice_counter (
  boutique_id uuid not null references boutique,
  financial_year text not null,
  last_number int not null,
  primary key (boutique_id, financial_year)
);

create table if not exists bill (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  invoice_no text not null,
  financial_year text not null,
  request_key uuid not null,
  request_hash text not null,
  customer_id uuid not null references customer,
  status text not null default 'completed' check (status in ('completed', 'cancelled')),
  customer_snapshot jsonb not null,
  seller_snapshot jsonb not null,
  subtotal bigint not null,
  discount bigint not null,
  taxable bigint not null,
  cgst bigint not null,
  sgst bigint not null,
  igst bigint not null,
  round_off bigint not null,
  total bigint not null,
  created_by uuid not null references app_user,
  created_at timestamptz not null default now(),
  unique (boutique_id, financial_year, invoice_no),
  unique (boutique_id, request_key)
);

create table if not exists bill_line (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  bill_id uuid not null references bill,
  line_no int not null,
  variant_id uuid not null references variant,
  description text not null,
  hsn_code text not null,
  quantity int not null check (quantity > 0),
  unit_price bigint not null,
  discount bigint not null,
  taxable bigint not null,
  rate_bp int not null,
  cgst bigint not null,
  sgst bigint not null,
  igst bigint not null,
  total bigint not null
);

create table if not exists payment (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  bill_id uuid not null references bill,
  direction text not null default 'in' check (direction in ('in', 'out')),
  method text not null check (method in ('cash', 'upi', 'card')),
  amount bigint not null check (amount > 0),
  reference text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  boutique_id uuid not null references boutique,
  user_id uuid not null references app_user,
  entity text not null,
  entity_id uuid not null,
  action text not null,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

-- Current stock is kept on the variant so lookups never add up the whole history.
alter table variant add column if not exists stock int;
update variant v set stock = m.total
  from (select variant_id, sum(quantity_change) as total from stock_movement group by variant_id) m
 where v.id = m.variant_id and v.stock is null;
update variant set stock = 0 where stock is null;
alter table variant alter column stock set default 0;
alter table variant alter column stock set not null;

create or replace function apply_stock_movement() returns trigger language plpgsql as $f$
begin
  update variant set stock = stock + new.quantity_change where id = new.variant_id;
  return new;
end $f$;
drop trigger if exists stock_moved on stock_movement;
create trigger stock_moved after insert on stock_movement for each row execute function apply_stock_movement();

-- Daily totals so the home page does not read every bill.
create table if not exists sales_day (
  boutique_id uuid not null references boutique,
  day date not null,
  bills int not null,
  sales bigint not null,
  pieces int not null,
  primary key (boutique_id, day)
);
create table if not exists sales_day_payment (
  boutique_id uuid not null references boutique,
  day date not null,
  method text not null,
  amount bigint not null,
  primary key (boutique_id, day, method)
);
create table if not exists sales_day_item (
  boutique_id uuid not null references boutique,
  day date not null,
  variant_id uuid not null references variant,
  description text not null,
  quantity int not null,
  primary key (boutique_id, day, variant_id)
);

create index if not exists product_by_name on product (boutique_id, name);
create index if not exists variant_by_product on variant (product_id);
create index if not exists variant_by_stock on variant (boutique_id, stock) where active;
create index if not exists bill_by_date on bill (boutique_id, created_at desc);
create index if not exists bill_by_customer on bill (customer_id, created_at desc);
create index if not exists bill_by_number on bill (boutique_id, invoice_no);
create index if not exists bill_line_by_bill on bill_line (bill_id);
create index if not exists payment_by_bill on payment (bill_id);
create index if not exists movement_by_variant on stock_movement (variant_id, created_at);

-- Boutique isolation: requests run as app_rw, which only sees its own rows.
do $$
declare t text;
begin
  if not exists (select 1 from pg_roles where rolname = 'app_rw') then
    create role app_rw nologin;
  end if;
  -- Hosted databases do not give a superuser, so allow this login to switch to app_rw.
  execute format('grant app_rw to %I', current_user);
  grant usage on schema public to app_rw;
  foreach t in array array['app_user','customer','tax_rule','product','variant','stock_movement',
                           'invoice_counter','bill','bill_line','payment','audit_log',
                           'sales_day','sales_day_payment','sales_day_item'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant on %I', t);
    execute format($p$create policy tenant on %I
      using (boutique_id = (select current_setting('app.boutique_id')::uuid))
      with check (boutique_id = (select current_setting('app.boutique_id')::uuid))$p$, t);
    execute format('grant select, insert, update, delete on %I to app_rw', t);
  end loop;
  alter table boutique enable row level security;
  drop policy if exists tenant on boutique;
  create policy tenant on boutique
    using (id = current_setting('app.boutique_id')::uuid)
    with check (id = current_setting('app.boutique_id')::uuid);
  grant select, update on boutique to app_rw;
  grant usage on all sequences in schema public to app_rw;
end $$;

-- Fill daily totals once for bills saved before these tables existed.
do $$
begin
  if exists (select 1 from sales_day) then return; end if;
  insert into sales_day
  select b.boutique_id, (b.created_at at time zone 'Asia/Kolkata')::date, count(*), sum(b.total), sum(l.pieces)
    from bill b join (select bill_id, sum(quantity) as pieces from bill_line group by bill_id) l on l.bill_id = b.id
   where b.status = 'completed' group by 1, 2;
  insert into sales_day_payment
  select b.boutique_id, (b.created_at at time zone 'Asia/Kolkata')::date, p.method, sum(p.amount)
    from payment p join bill b on b.id = p.bill_id
   where b.status = 'completed' and p.direction = 'in' group by 1, 2, 3;
  insert into sales_day_item
  select b.boutique_id, (b.created_at at time zone 'Asia/Kolkata')::date, l.variant_id, min(l.description), sum(l.quantity)
    from bill_line l join bill b on b.id = l.bill_id
   where b.status = 'completed' group by 1, 2, 3;
end $$;

-- Sign-in and upgrade records are for the server's own login only.
alter table session enable row level security;
alter table schema_applied enable row level security;

-- Some providers (Supabase) publish the public schema through their own web API. Shut that off.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
    end if;
  end loop;
end $$;
