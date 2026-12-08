-- Everything beyond core billing: branding, modules, returns, stitching, stock control, platform admin.

alter table boutique
  add column if not exists phone text not null default '',
  add column if not exists logo text not null default '',
  add column if not exists brand_color text not null default '#7a2e5f',
  add column if not exists footer_note text not null default 'Thank you! Please visit again.',
  add column if not exists licensed_modules jsonb not null default '["returns","stitching","labels","whatsapp"]',
  add column if not exists enabled_modules jsonb not null default '["returns","stitching","labels","whatsapp"]',
  add column if not exists cashier_can_return boolean not null default true,
  add column if not exists cashier_can_stitch boolean not null default true,
  add column if not exists cashier_can_receive_stock boolean not null default false,
  add column if not exists return_days int not null default 7,
  add column if not exists stitching_hsn text not null default '9988',
  add column if not exists next_stitch int not null default 1,
  add column if not exists rates_confirmed boolean not null default false,
  add column if not exists active boolean not null default true,
  add column if not exists recovery_hash text not null default '',
  add column if not exists created_at timestamptz not null default now();

alter table boutique drop constraint if exists boutique_label_paper_check;
update boutique set label_paper = '50x30' where label_paper = 'roll';
alter table boutique alter column label_paper set default '50x30';
alter table boutique add constraint boutique_label_paper_check check (label_paper in ('50x30', '38x25', 'a4'));

alter table tax_rule add column if not exists name text not null default '';
alter table variant
  add column if not exists cost bigint not null default 0,
  add column if not exists reorder_level int not null default 3;
alter table customer add column if not exists notes text not null default '';
create index customer_by_date on customer (boutique_id, created_at desc, id);
create index variant_low on variant (boutique_id, stock) where active and stock <= reorder_level;

alter table stock_movement drop constraint if exists stock_movement_kind_check;
alter table stock_movement add constraint stock_movement_kind_check
  check (kind in ('receipt', 'sale', 'cancel', 'adjustment', 'return', 'damaged'));

create table measurement_template (
  boutique_id uuid not null references boutique,
  garment_type text not null,
  fields jsonb not null,
  primary key (boutique_id, garment_type)
);

create table stitching_order (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  order_no text not null,
  customer_id uuid not null references customer,
  garment_type text not null,
  status text not null default 'received'
    check (status in ('received', 'in_progress', 'trial', 'ready', 'delivered', 'cancelled')),
  measurements jsonb not null default '[]',
  instructions text not null default '',
  own_material boolean not null default true,
  material_note text not null default '',
  tailor text not null default '',
  charge bigint not null check (charge >= 0),
  extras jsonb not null default '[]',
  total bigint not null check (total >= 0),
  due_date date,
  bill_id uuid references bill,
  created_by uuid not null references app_user,
  created_at timestamptz not null default now(),
  unique (boutique_id, order_no)
);
create index stitching_by_status on stitching_order (boutique_id, status, due_date);
create index stitching_by_customer on stitching_order (customer_id, created_at desc);

create table return_note (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  note_no text not null,
  request_key uuid not null,
  bill_id uuid not null references bill,
  customer_id uuid not null references customer,
  reason text not null,
  refund_method text not null check (refund_method in ('cash', 'upi', 'card', 'credit')),
  taxable bigint not null,
  cgst bigint not null,
  sgst bigint not null,
  igst bigint not null,
  total bigint not null,
  credit_balance bigint not null default 0 check (credit_balance >= 0),
  created_by uuid not null references app_user,
  created_at timestamptz not null default now(),
  unique (boutique_id, note_no),
  unique (boutique_id, request_key)
);
create index return_by_date on return_note (boutique_id, created_at desc);
create index return_by_bill on return_note (bill_id);
create index return_by_customer on return_note (customer_id) where credit_balance > 0;

create table return_line (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references boutique,
  return_id uuid not null references return_note,
  bill_line_id uuid not null references bill_line,
  variant_id uuid references variant,
  description text not null,
  hsn_code text not null,
  quantity int not null check (quantity > 0),
  rate_bp int not null,
  taxable bigint not null,
  cgst bigint not null,
  sgst bigint not null,
  igst bigint not null,
  total bigint not null,
  resalable boolean not null
);
create index return_line_by_return on return_line (return_id);
create index return_line_by_bill_line on return_line (bill_line_id);

create table doc_counter (
  boutique_id uuid not null references boutique,
  kind text not null,
  financial_year text not null,
  last_number int not null,
  primary key (boutique_id, kind, financial_year)
);

alter table bill_line alter column variant_id drop not null;
alter table bill_line
  add column if not exists stitching_order_id uuid references stitching_order,
  add column if not exists cost bigint not null default 0;

alter table payment alter column bill_id drop not null;
alter table payment
  add column if not exists stitching_order_id uuid references stitching_order,
  add column if not exists return_id uuid references return_note;
alter table payment drop constraint if exists payment_method_check;
alter table payment add constraint payment_method_check check (method in ('cash', 'upi', 'card', 'credit', 'advance'));
create index payment_by_date on payment (boutique_id, created_at);
create index payment_by_stitching on payment (stitching_order_id) where stitching_order_id is not null;

-- Money received is now read from payments directly.
drop table if exists sales_day_payment;
alter table sales_day add column if not exists returns bigint not null default 0;

-- Software administrator of the online edition. Not visible to boutique requests.
create table platform_admin (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table admin_session (
  token_hash text primary key,
  admin_id uuid not null references platform_admin,
  expires_at timestamptz not null
);
alter table platform_admin enable row level security;
alter table admin_session enable row level security;

do $$
declare t text; r text;
begin
  foreach t in array array['measurement_template', 'stitching_order', 'return_note', 'return_line', 'doc_counter'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant on %I
      using (boutique_id = (select current_setting('app.boutique_id')::uuid))
      with check (boutique_id = (select current_setting('app.boutique_id')::uuid))$p$, t);
    execute format('grant select, insert, update, delete on %I to app_rw', t);
  end loop;
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
    end if;
  end loop;
end $$;

-- Shops created by version 1 need the same starting lists a new shop gets.
insert into measurement_template (boutique_id, garment_type, fields)
select b.id, t.name, t.fields from boutique b cross join (values
    ('Blouse', '["Length", "Bust", "Waist", "Shoulder", "Sleeve length", "Arm round", "Front neck depth", "Back neck depth"]'::jsonb),
    ('Kurti', '["Length", "Bust", "Waist", "Hip", "Shoulder", "Sleeve length"]'::jsonb),
    ('Dress / Frock', '["Full length", "Bust", "Waist", "Hip", "Shoulder", "Sleeve length"]'::jsonb),
    ('Lehenga', '["Waist", "Hip", "Length", "Flare"]'::jsonb),
    ('Trousers / Salwar', '["Waist", "Hip", "Length", "Thigh", "Bottom opening"]'::jsonb),
    ('Other', '[]'::jsonb)
  ) as t(name, fields);
insert into tax_rule (boutique_id, name, hsn_code, rate_bp)
select b.id, 'Stitching services', '9988', 500 from boutique b
 where not exists (select 1 from tax_rule r where r.boutique_id = b.id and r.hsn_code = '9988');
