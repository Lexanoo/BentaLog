-- =====================================================================
-- BentaLog database for Supabase
-- Run this whole file once: Supabase dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again after updating BentaLog: tables are only created when missing,
-- and functions, policies and the photo bucket settings are replaced.
--
-- Sign-in is Firebase Authentication. Supabase checks each Firebase ID token itself (Authentication ->
-- Sign In / Providers -> Third-Party Auth -> Firebase) and rejects tokens from any other Firebase project.
-- public.uid() below is the signed-in person's Firebase user id (text), or null for anyone not signed in.
-- Change firebase_project() if your Firebase project id isn't bentalog-c934e.
--
-- Who may do what (row-level security, enforced by the database, not just the screens):
--   members of a shop see its data; only owners change setup, products, stock and users;
--   staff record sales through record_sale(), which assigns the receipt number and takes stock out in one transaction.
--   Online payment (HitPay) API keys and a sale's `pay` field are written only by the server (supabase/functions).
-- Times are milliseconds since 1970 (JavaScript's Date.now()), stored as bigint.
-- =====================================================================

create or replace function public.ms_now() returns bigint language sql volatile as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint
$$;
-- text that can be shown on a page without escaping (no markup characters)
create or replace function public.plain(t text) returns boolean language sql immutable as $$
  select t is null or t !~ '[<>"''&]'
$$;

-- Firebase project whose sign-ins this database accepts (Firebase console -> Project settings -> Project ID)
create or replace function public.firebase_project() returns text language sql immutable as $$
  select 'bentalog-c934e'
$$;
-- The signed-in person's Firebase user id, taken from their verified Firebase ID token; null when nobody is signed in,
-- and also null until the account's email address is confirmed (Google sign-ins always are), so nobody gets in
-- with an email they don't own. Firebase tokens carry no Supabase `role`, so requests run as the anon role:
-- every rule below checks uid() instead.
create or replace function public.uid() returns text language sql stable as $$
  select case when auth.jwt()->>'iss' = 'https://securetoken.google.com/' || public.firebase_project()
               and auth.jwt()->>'aud' = public.firebase_project()
               and auth.jwt()->>'email_verified' = 'true'
              then nullif(auth.jwt()->>'sub', '') end
$$;

-- An earlier run of this file used Supabase sign-in (uuid user ids tied to auth.users).
-- Switch those columns to text Firebase ids. Rules are dropped first (they're recreated below), since they use these columns.
do $$
declare r record; c record;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'members'
                 and column_name = 'user_id' and data_type = 'uuid'
                 and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name = 'name')) then
    return;
  end if;
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
  for c in select * from (values ('profiles', 'id'), ('workspaces', 'created_by'), ('members', 'user_id'), ('sales', 'by_user'),
                                 ('stock_moves', 'by_user'), ('paymongo_keys', 'connected_by')) v(t, col) loop
    continue when not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = c.t and column_name = c.col and data_type = 'uuid');
    for r in select con.conname from pg_constraint con
             where con.conrelid = ('public.' || c.t)::regclass and con.contype = 'f' and con.confrelid = 'auth.users'::regclass loop
      execute format('alter table public.%I drop constraint %I', c.t, r.conname);
    end loop;
    execute format('alter table public.%I alter column %I drop default', c.t, c.col);
    execute format('alter table public.%I alter column %I type text using %I::text', c.t, c.col, c.col);
    if c.col = 'by_user' or c.col = 'created_by' then
      execute format('alter table public.%I alter column %I set default public.uid()', c.t, c.col);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Upgrading a project that has tables from BentaLog's earlier Supabase version (uuid ids, timestamp columns):
-- those tables are renamed old_* with their data, and copied into the new tables at the end of this file.
-- Old database functions whose names are reused below with other arguments or results are removed.
-- ---------------------------------------------------------------------

do $$
declare
  t text; idx record;
  -- a table is from the earlier version when it lacks a column this version has
  marks constant jsonb := '{"profiles":"provider","workspaces":"paymongo","members":"name","stores":"__uuid_id","payment_methods":"qr",
                            "products":"photo","sales":"unpaid","closings":"workspace_id_text"}';
  is_old boolean;
begin
  foreach t in array array['profiles', 'workspaces', 'members', 'stores', 'payment_methods', 'products', 'sales', 'closings'] loop
    continue when to_regclass('public.' || t) is null;
    if marks->>t in ('__uuid_id', 'workspace_id_text') then
      is_old := exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t
                        and column_name = case when t = 'stores' then 'id' else 'workspace_id' end and data_type = 'uuid');
    else
      is_old := not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = marks->>t);
    end if;
    continue when not is_old;
    if to_regclass('public.old_' || t) is not null then
      raise exception 'Both % and old_% exist. Rename or delete old_% in Table Editor, then run this file again.', t, t, t;
    end if;
    execute format('alter table public.%I rename to %I', t, 'old_' || t);
    -- index names are shared by the whole schema: move the old ones out of the way of the new tables'
    for idx in select indexname from pg_indexes where schemaname = 'public' and tablename = 'old_' || t and indexname not like 'old\_%' loop
      execute format('alter index public.%I rename to %I', idx.indexname, left('old_' || idx.indexname, 63));
    end loop;
    raise notice 'Kept the earlier version''s % table as old_%', t, t;
  end loop;
end $$;

do $$
declare r record;
  keep constant text[] := array[
    'ms_now() bigint', 'plain(text) boolean', 'is_member(text) boolean', 'is_owner(text) boolean', 'in_shop(text) boolean',
    'new_code() text', 'create_workspace(text, text, text, jsonb) text', 'join_workspace(text) jsonb', 'new_join_code(text) text',
    'touch_member(text) void', 'record_sale(text, text, jsonb, text, numeric, text, text, bigint, boolean, text) sales',
    'void_sale(text, text, text) sales', 'move_stock(text, text, text, jsonb, text, text, text, text, boolean, text) stock_moves',
    'pm_cancel_sale(text, text, text) jsonb', 'pm_payment_event(text, text, boolean, bigint, text, text, numeric, numeric, text) void',
    'members_guard() trigger', 'handle_new_user() trigger'];
begin
  for r in
    select p.oid::regprocedure as sig, p.proname || '(' || oidvectortypes(p.proargtypes) || ') ' || pg_get_function_result(p.oid) as shape
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('is_member', 'is_owner', 'in_shop', 'shares_workspace', 'new_code', 'create_workspace',
      'join_workspace', 'new_join_code', 'touch_member', 'set_member', 'remove_member', 'record_sale', 'void_sale', 'move_stock',
      'pm_cancel_sale', 'pm_payment_event', 'members_guard', 'handle_new_user')
  loop
    if not (r.shape = any(keep)) then execute 'drop function ' || r.sig || ' cascade'; end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id          text primary key,                       -- the Firebase user id
  name        text not null default '' check (char_length(name) <= 80),
  email       text,
  avatar      text check (avatar is null or (avatar ~ '^https://' and char_length(avatar) < 2000)),
  provider    text,
  last_login  bigint
);

create table if not exists public.workspaces (
  id          text primary key default gen_random_uuid()::text,
  name        text not null check (char_length(name) between 1 and 60),
  settings    jsonb not null default '{}'::jsonb check (pg_column_size(settings) < 20000),
  join_code   text unique,
  paymongo    jsonb,                                   -- no longer used (online payments moved to HitPay)
  created_by  text default public.uid(),
  created_at  bigint not null default public.ms_now()
);

create table if not exists public.members (
  workspace_id text not null references public.workspaces(id) on delete cascade,
  user_id      text not null,                          -- the Firebase user id
  role         text not null default 'staff' check (role in ('owner', 'staff')),
  status       text not null default 'pending' check (status in ('active', 'pending', 'disabled')),
  name         text not null default '' check (char_length(name) <= 80),
  email        text not null default '',
  avatar       text check (avatar is null or (avatar ~ '^https://' and char_length(avatar) < 2000)),
  last_seen    bigint,
  created_at   bigint not null default public.ms_now(),
  primary key (workspace_id, user_id)
);
create index if not exists members_user_idx on public.members (user_id);

create table if not exists public.stores (
  id           text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 40),
  prefix       text not null check (prefix ~ '^[A-Z0-9]{2,4}$'),
  seq          integer not null default 0 check (seq >= 0),   -- last receipt number used
  created_at   bigint not null default public.ms_now(),
  unique (workspace_id, prefix)
);

create table if not exists public.payment_methods (
  id           text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 40),
  kind         text not null check (kind in ('cash', 'digital', 'online', 'credit')),
  active       boolean not null default true,
  qr           text check (qr is null or (char_length(qr) < 1000000 and qr ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$')),
  account      text not null default '' check (char_length(account) <= 80),
  created_at   bigint not null default public.ms_now()
);

create table if not exists public.products (
  id           text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  store_id     text not null references public.stores(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 100),
  category     text not null default '' check (char_length(category) <= 40),
  sku          text not null default '' check (char_length(sku) <= 40),
  price        numeric(14,2) not null check (price >= 0 and price < 1000000000),
  cost         numeric(14,2) check (cost >= 0),
  unit         text not null default 'pc' check (char_length(unit) between 1 and 12 and public.plain(unit)),
  step         numeric(8,2) not null default 1 check (step > 0),
  stock        numeric(14,2) check (stock >= 0),       -- null = stock not tracked
  reorder      numeric(14,2) check (reorder >= 0),     -- low-stock alert; null = the shop's default
  active       boolean not null default true,
  -- a photo must be a file in this project's product-photos bucket, under this very product
  photo        text check (photo is null or (char_length(photo) < 2000 and photo ~ '^https://[^/]+/storage/v1/object/public/product-photos/')),
  photo_path   text check (photo_path is null or photo_path ~ ('^' || workspace_id || '/' || id || '/[a-z0-9]{8,40}[.](webp|jpg|png)$')),
  created_at   bigint not null default public.ms_now()
);
create index if not exists products_ws_idx on public.products (workspace_id);
create index if not exists products_store_idx on public.products (store_id);

create table if not exists public.sales (
  id           text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  store_id     text not null references public.stores(id) on delete restrict,
  receipt_no   text not null check (char_length(receipt_no) between 1 and 40 and public.plain(receipt_no)),
  ts           bigint not null,                         -- when the sale happened
  items        jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 300),
  total        numeric(14,2) not null,
  method_id    text references public.payment_methods(id) on delete restrict,
  tendered     numeric(14,2),
  customer     text check (char_length(customer) <= 60),
  ref          text check (char_length(ref) <= 60),
  late         boolean not null default false,
  recorded_ts  bigint,                                  -- when it was entered
  paid_ts      bigint,                                  -- pay-later sales: when collected
  voided       jsonb,                                   -- {reason, ts, by}
  unpaid       boolean not null default false,          -- pay-later and not collected yet
  by_name      text not null default '' check (char_length(by_name) <= 80),
  by_user      text default public.uid(),
  pay          jsonb,                                   -- online payment: {provider, mode, status, qr, url, ...}; server only
  unique (workspace_id, receipt_no)
);
create index if not exists sales_ws_ts_idx on public.sales (workspace_id, ts);
create index if not exists sales_unpaid_idx on public.sales (workspace_id) where unpaid;

create table if not exists public.stock_moves (
  id           text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  store_id     text not null references public.stores(id) on delete cascade,
  kind         text not null check (kind in ('restock', 'adjust', 'count')),
  ts           bigint not null,
  items        jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 500),
  total        numeric(14,2) not null default 0,
  supplier     text not null default '' check (char_length(supplier) <= 60),
  ref          text not null default '' check (char_length(ref) <= 60),
  note         text not null default '' check (char_length(note) <= 200),
  reason       text not null default '' check (char_length(reason) <= 60),
  by_name      text not null default '' check (char_length(by_name) <= 80),
  by_user      text default public.uid()
);
create index if not exists moves_ws_ts_idx on public.stock_moves (workspace_id, ts);

create table if not exists public.closings (
  id           text primary key,                        -- storeId_day
  workspace_id text not null references public.workspaces(id) on delete cascade,
  store_id     text not null references public.stores(id) on delete cascade,
  day          text not null,
  expected     numeric(14,2) not null,
  counted      numeric(14,2) not null,
  diff         numeric(14,2) not null,
  by_name      text not null default '',
  created_at   bigint not null default public.ms_now()
);

-- Online payments go through HitPay ({connected, live, since}; written by the server only)
alter table public.workspaces add column if not exists hitpay jsonb;

-- HitPay: each shop's API key, and which sale each HitPay payment request belongs to. Server only.
create table if not exists public.hitpay_keys (
  workspace_id   text primary key references public.workspaces(id) on delete cascade,
  api_key        text not null,
  live           boolean not null default false,       -- false = HitPay sandbox (test) account
  connected_by   text,
  connected_at   bigint
);
create table if not exists public.hitpay_refs (
  id           text primary key,                        -- HitPay payment request id
  workspace_id text not null references public.workspaces(id) on delete cascade,
  sale_id      text not null,
  created_at   bigint not null default public.ms_now()
);

-- From the earlier PayMongo version: no longer used, kept closed. Delete them in Table Editor if you like.
create table if not exists public.paymongo_keys (
  workspace_id   text primary key references public.workspaces(id) on delete cascade,
  secret_key     text not null,
  live           boolean not null default false,
  webhook_id     text,
  webhook_secret text,
  connected_by   text,
  connected_at   bigint
);
create table if not exists public.paymongo_refs (
  id           text primary key,                        -- payment intent or checkout session id
  workspace_id text not null references public.workspaces(id) on delete cascade,
  sale_id      text not null,
  created_at   bigint not null default public.ms_now()
);

-- ---------------------------------------------------------------------
-- Membership checks used by the policies (security definer: they read members without recursion)
-- ---------------------------------------------------------------------

create or replace function public.is_member(ws text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where workspace_id = ws and user_id = public.uid() and status = 'active');
$$;
create or replace function public.is_owner(ws text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where workspace_id = ws and user_id = public.uid() and status = 'active' and role = 'owner');
$$;
create or replace function public.in_shop(ws text) returns boolean   -- any status: pending people still see the shop's name
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where workspace_id = ws and user_id = public.uid());
$$;

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------

alter table public.profiles        enable row level security;
alter table public.workspaces      enable row level security;
alter table public.members         enable row level security;
alter table public.stores          enable row level security;
alter table public.payment_methods enable row level security;
alter table public.products        enable row level security;
alter table public.sales           enable row level security;
alter table public.stock_moves     enable row level security;
alter table public.closings        enable row level security;
alter table public.paymongo_keys   enable row level security;   -- no policies: closed to every app user
alter table public.paymongo_refs   enable row level security;
alter table public.hitpay_keys     enable row level security;   -- no policies: closed to every app user
alter table public.hitpay_refs     enable row level security;

-- Firebase sign-ins arrive as the anon role (see uid() at the top), so anon and authenticated get the same table rights;
-- the rules below decide what each person sees, and someone who isn't signed in (uid() is null) gets nothing.
revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
revoke all on public.paymongo_keys, public.paymongo_refs, public.hitpay_keys, public.hitpay_refs from anon, authenticated;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy "own profile" on public.profiles for all to anon, authenticated
  using (id = public.uid()) with check (id = public.uid());

-- shops are created and invite codes changed through functions below; owners edit the name and settings
create policy "see my shops" on public.workspaces for select to anon, authenticated using (public.in_shop(id));
create policy "owners edit" on public.workspaces for update to anon, authenticated using (public.is_owner(id)) with check (public.is_owner(id));
revoke insert, update, delete on public.workspaces from anon, authenticated;
grant update (name, settings) on public.workspaces to anon, authenticated;

create policy "see members" on public.members for select to anon, authenticated
  using (user_id = public.uid() or public.is_member(workspace_id));
create policy "edit members" on public.members for update to anon, authenticated
  using (user_id = public.uid() or public.is_owner(workspace_id));
create policy "owners remove others" on public.members for delete to anon, authenticated
  using (user_id <> public.uid() and public.is_owner(workspace_id));
revoke insert, update on public.members from anon, authenticated;
grant update (role, status, name, email, avatar, last_seen) on public.members to anon, authenticated;

create policy "members read" on public.stores for select to anon, authenticated using (public.is_member(workspace_id));
create policy "owners write" on public.stores for all to anon, authenticated using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));

create policy "members read" on public.payment_methods for select to anon, authenticated using (public.is_member(workspace_id));
create policy "owners write" on public.payment_methods for all to anon, authenticated using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));

create policy "members read" on public.products for select to anon, authenticated using (public.is_member(workspace_id));
create policy "owners write" on public.products for all to anon, authenticated
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id) and exists (select 1 from public.stores s where s.id = store_id and s.workspace_id = products.workspace_id));

-- staff record sales with record_sale(); owners may also add sales directly (sample sales, restoring a backup)
create policy "members read" on public.sales for select to anon, authenticated using (public.is_member(workspace_id));
create policy "owners add" on public.sales for insert to anon, authenticated
  with check (public.is_owner(workspace_id) and by_user = public.uid()
    and exists (select 1 from public.stores s where s.id = store_id and s.workspace_id = sales.workspace_id));
create policy "owners mark paid" on public.sales for update to anon, authenticated using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));
create policy "owners delete" on public.sales for delete to anon, authenticated using (public.is_owner(workspace_id));
revoke insert, update on public.sales from anon, authenticated;
grant insert (id, workspace_id, store_id, receipt_no, ts, items, total, method_id, tendered, customer, ref, late, recorded_ts, paid_ts, voided, unpaid, by_name, by_user)
  on public.sales to anon, authenticated;
grant update (paid_ts, unpaid) on public.sales to anon, authenticated;

create policy "members read" on public.stock_moves for select to anon, authenticated using (public.is_member(workspace_id));
create policy "owners write" on public.stock_moves for all to anon, authenticated using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id) and by_user = public.uid());

create policy "members read" on public.closings for select to anon, authenticated using (public.is_member(workspace_id));
create policy "owners write" on public.closings for all to anon, authenticated using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));

-- people change their own details; owners change other people's role and status, never their own
create or replace function public.members_guard() returns trigger language plpgsql as $$
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;   -- the server or the SQL editor
  if public.uid() is null then raise exception 'You need to sign in first.' using errcode = '42501'; end if;
  if new.workspace_id <> old.workspace_id or new.user_id <> old.user_id then
    raise exception 'That change isn''t allowed.' using errcode = '42501';
  end if;
  if old.user_id = public.uid() then
    if new.role <> old.role or new.status <> old.status then
      raise exception 'You can''t change your own role or status. Ask another owner.' using errcode = '42501';
    end if;
  elsif not public.is_owner(old.workspace_id)
     or new.name is distinct from old.name or new.email is distinct from old.email
     or new.avatar is distinct from old.avatar or new.last_seen is distinct from old.last_seen then
    raise exception 'Only owners can change other people''s access.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists members_guard on public.members;
create trigger members_guard before update on public.members for each row execute function public.members_guard();

-- ---------------------------------------------------------------------
-- Profiles: the app saves each person's profile when they sign in (Firebase users never reach Supabase's auth.users)
-- ---------------------------------------------------------------------

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

-- Shops made before sign-in moved to Firebase belong to the earlier accounts' ids. When someone signs in with
-- a verified email (Google sign-ins always are), they take over the shop access those accounts had under that email.
-- Email-and-password accounts can be linked by an owner in the SQL Editor instead (README -> Moving data in).
create or replace function public.claim_my_shops() returns integer
language plpgsql security definer set search_path = public as $$
declare me text := public.uid(); em text := lower(auth.jwt()->>'email'); n integer := 0; k integer;
begin
  if me is null or em is null or coalesce(auth.jwt()->>'email_verified', 'false') <> 'true' then return 0; end if;
  -- memberships of an earlier (non-Firebase) account with the same email in the new tables
  update members m set user_id = me
    from profiles p
    where p.id = m.user_id and lower(p.email) = em and p.id <> me and p.id ~ '^[0-9a-f-]{36}$'
      and not exists (select 1 from members x where x.workspace_id = m.workspace_id and x.user_id = me);
  get diagnostics n = row_count;
  -- memberships copied from the earlier Supabase version's tables (old_members, old_profiles)
  if to_regclass('public.old_members') is not null and to_regclass('public.old_profiles') is not null then
    insert into members (workspace_id, user_id, role, status, name, email, created_at)
      select m.workspace_id::text, me, m.role, m.status, left(coalesce(p.full_name, ''), 80), coalesce(p.email, ''), ms_now()
      from old_members m join old_profiles p on p.id = m.user_id
      where lower(p.email) = em and exists (select 1 from workspaces w where w.id = m.workspace_id::text)
      on conflict do nothing;
    get diagnostics k = row_count; n := n + k;
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Actions the app calls (supabase.rpc). Each checks who is calling.
-- ---------------------------------------------------------------------

create or replace function public.new_code() returns text language plpgsql volatile as $$
declare a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea; c text;
begin
  loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex'); c := '';   -- random bytes without needing pgcrypto
    for i in 0..5 loop c := c || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop;
    exit when not exists (select 1 from public.workspaces where join_code = c);
  end loop;
  return c;
end $$;

-- the caller becomes the owner; comes with one business and four payment methods
create or replace function public.create_workspace(p_name text, p_store text default 'Main store', p_prefix text default 'MS', p_settings jsonb default '{}'::jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare ws text; pr profiles; t bigint := ms_now(); n text := btrim(coalesce(p_name, ''));
begin
  if public.uid() is null then raise exception 'You need to sign in first.' using errcode = '42501'; end if;
  if n = '' then raise exception 'Enter a shop name.'; end if;
  select * into pr from profiles where id = public.uid();
  insert into workspaces (name, settings, join_code, created_by, created_at)
    values (left(n, 60), coalesce(p_settings, '{}'::jsonb) || jsonb_build_object('business', left(n, 60)), new_code(), public.uid(), t)
    returning id into ws;
  insert into members (workspace_id, user_id, role, status, name, email, avatar, last_seen, created_at)
    values (ws, public.uid(), 'owner', 'active', coalesce(pr.name, ''), coalesce(pr.email, ''), pr.avatar, t, t);
  insert into stores (workspace_id, name, prefix, created_at)
    values (ws, left(coalesce(nullif(btrim(p_store), ''), 'Main store'), 40), coalesce(nullif(upper(btrim(p_prefix)), ''), 'MS'), t);
  insert into payment_methods (workspace_id, name, kind, created_at) values
    (ws, 'Cash', 'cash', t), (ws, 'E-wallet', 'digital', t + 1), (ws, 'Card', 'digital', t + 2), (ws, 'Pay later', 'credit', t + 3);
  return ws;
end $$;

-- asks to join with an invite code; the owner approves under Users
create or replace function public.join_workspace(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w workspaces; pr profiles;
begin
  if public.uid() is null then raise exception 'You need to sign in first.' using errcode = '42501'; end if;
  select * into w from workspaces where join_code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'No shop uses that invite code. Check it with the owner.'; end if;
  select * into pr from profiles where id = public.uid();
  insert into members (workspace_id, user_id, role, status, name, email, avatar)
    values (w.id, public.uid(), 'staff', 'pending', coalesce(pr.name, ''), coalesce(pr.email, ''), pr.avatar)
    on conflict do nothing;
  return jsonb_build_object('workspaceId', w.id, 'name', w.name);
end $$;

create or replace function public.new_join_code(p_ws text) returns text
language plpgsql security definer set search_path = public as $$
declare c text := new_code();
begin
  if not is_owner(p_ws) then raise exception 'Only owners can change this.' using errcode = '42501'; end if;
  update workspaces set join_code = c where id = p_ws;
  return c;
end $$;

create or replace function public.touch_member(p_ws text) returns void
language sql security definer set search_path = public as $$
  update members set last_seen = ms_now() where workspace_id = p_ws and user_id = public.uid();
$$;

-- One transaction gives the next receipt number and takes items out of stock,
-- so two phones selling at once can't get the same receipt number or oversell.
-- The cost price kept on each line comes from the product, not from the phone.
create or replace function public.record_sale(p_ws text, p_store text, p_items jsonb, p_method text,
  p_tendered numeric default null, p_customer text default null, p_ref text default null,
  p_ts bigint default null, p_late boolean default false, p_by_name text default '')
returns sales language plpgsql security definer set search_path = public as $$
declare st stores; pm payment_methods; it jsonb; pr products; q numeric; price numeric; total numeric := 0;
        lines jsonb := '[]'::jsonb; need jsonb := '{}'::jsonb; k text; n int; rno text; s sales; now_ms bigint := ms_now();
begin
  if not is_member(p_ws) then raise exception 'You are not allowed to record sales here.' using errcode = '42501'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'The sale has no items.'; end if;
  if jsonb_array_length(p_items) > 300 then raise exception 'A sale can have up to 300 lines.'; end if;
  select * into st from stores where id = p_store and workspace_id = p_ws for update;
  if not found then raise exception 'You are not allowed to record sales here.' using errcode = '42501'; end if;
  select * into pm from payment_methods where id = p_method and workspace_id = p_ws;
  if not found then raise exception 'Pick a payment method.'; end if;
  if pm.kind = 'credit' and btrim(coalesce(p_customer, '')) = '' then raise exception 'Enter the customer''s name.'; end if;
  if p_ts is not null and p_ts > now_ms + 60000 then raise exception 'A late entry must be earlier than the current time.'; end if;

  for it in select value from jsonb_array_elements(p_items) loop
    q := round((it->>'qty')::numeric, 2); price := round((it->>'price')::numeric, 2);
    if q is null or q <= 0 then raise exception 'Each item needs a quantity above 0.'; end if;
    if price is null or price < 0 then raise exception 'Each item needs a price.'; end if;
    pr := null;
    if coalesce(it->>'pid', '') <> '' then
      select * into pr from products where id = it->>'pid' and store_id = p_store for update;
      if pr.id is not null and pr.stock is not null then
        need := jsonb_set(need, array[pr.id], to_jsonb(coalesce((need->>pr.id)::numeric, 0) + q));
        if pr.stock < (need->>pr.id)::numeric then
          raise exception 'Only % % of % left in stock.', pr.stock, pr.unit, pr.name;
        end if;
      end if;
    end if;
    total := total + price * q;
    lines := lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'pid', pr.id, 'name', left(coalesce(it->>'name', ''), 120), 'price', price, 'qty', q,
      'unit', left(regexp_replace(coalesce(nullif(it->>'unit', ''), 'pc'), '[<>"''&]', '', 'g'), 12),
      'cost', pr.cost)));
  end loop;

  for k in select jsonb_object_keys(need) loop
    update products set stock = round(stock - (need->>k)::numeric, 2) where id = k;
  end loop;
  update stores set seq = seq + 1 where id = p_store returning seq into n;
  rno := st.prefix || '-' || lpad(n::text, 4, '0');
  if exists (select 1 from sales where workspace_id = p_ws and receipt_no = rno) then
    raise exception 'Receipt % already exists. Change this business''s receipt prefix in Settings.', rno;
  end if;
  insert into sales (workspace_id, store_id, receipt_no, ts, items, total, method_id, tendered, customer, ref, late,
                     recorded_ts, unpaid, by_name, by_user)
    values (p_ws, p_store, rno, coalesce(p_ts, now_ms), lines, round(total, 2), p_method, p_tendered,
            nullif(left(btrim(coalesce(p_customer, '')), 60), ''), nullif(left(btrim(coalesce(p_ref, '')), 60), ''), coalesce(p_late, false),
            now_ms, pm.kind = 'credit', left(coalesce(p_by_name, ''), 80), public.uid())
    returning * into s;
  return s;
end $$;

-- owners: void with a reason and put the items back in stock
create or replace function public.void_sale(p_sale text, p_reason text, p_by_name text default '')
returns sales language plpgsql security definer set search_path = public as $$
declare s sales; it jsonb;
begin
  select * into s from sales where id = p_sale for update;
  if not found then raise exception 'That sale no longer exists.'; end if;
  if not is_owner(s.workspace_id) then raise exception 'Only owners can void sales.' using errcode = '42501'; end if;
  if s.voided is not null then raise exception 'This sale is already voided.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Enter a reason for voiding.'; end if;
  for it in select value from jsonb_array_elements(s.items) loop
    if coalesce(it->>'pid', '') <> '' then
      update products set stock = round(stock + (it->>'qty')::numeric, 2)
        where id = it->>'pid' and workspace_id = s.workspace_id and stock is not null;
    end if;
  end loop;
  update sales set voided = jsonb_build_object('reason', left(btrim(p_reason), 200), 'ts', ms_now(), 'by', left(coalesce(p_by_name, ''), 80)), unpaid = false
    where id = p_sale returning * into s;
  return s;
end $$;

-- Owners: receive a delivery ('restock'), or correct stock by hand ('adjust' adds or removes, 'count' sets what was counted).
-- p_lines: [{pid, qty, cost}] or [{pid, count}]. One transaction changes stock and logs the change.
create or replace function public.move_stock(p_ws text, p_store text, p_kind text, p_lines jsonb,
  p_supplier text default '', p_ref text default '', p_note text default '', p_reason text default '',
  p_update_cost boolean default false, p_by_name text default '')
returns stock_moves language plpgsql security definer set search_path = public as $$
declare l jsonb; pr products; base numeric; aft numeric; c numeric; items jsonb := '[]'::jsonb; tot numeric := 0; m stock_moves;
begin
  if not is_owner(p_ws) then raise exception 'Only owners can change stock.' using errcode = '42501'; end if;
  if p_kind not in ('restock', 'adjust', 'count') then raise exception 'Unknown kind of stock change.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one item.'; end if;
  for l in select value from jsonb_array_elements(p_lines) loop
    select * into pr from products where id = l->>'pid' and workspace_id = p_ws for update;
    if not found or pr.store_id <> p_store then raise exception 'A product in this list was deleted. Remove it and try again.'; end if;
    base := coalesce(pr.stock, 0);
    aft := round(case when l->>'count' is not null then (l->>'count')::numeric else base + (l->>'qty')::numeric end, 2);
    if aft is null then raise exception 'Enter a quantity for %.', pr.name; end if;
    if aft < 0 then raise exception '% can''t go below zero. Only % % in stock.', pr.name, base, pr.unit; end if;
    c := round(nullif(l->>'cost', '')::numeric, 2);
    if c < 0 then raise exception 'The cost of % can''t be negative.', pr.name; end if;
    update products set stock = aft, cost = case when p_kind = 'restock' and p_update_cost and c is not null then c else cost end where id = pr.id;
    items := items || jsonb_build_array(jsonb_build_object('pid', pr.id, 'name', pr.name, 'unit', pr.unit, 'qty', aft - base,
      'cost', c, 'before', pr.stock, 'after', aft));
    tot := tot + coalesce(c, 0) * greatest(0, aft - base);
  end loop;
  insert into stock_moves (workspace_id, store_id, kind, ts, items, total, supplier, ref, note, reason, by_name, by_user)
    values (p_ws, p_store, p_kind, ms_now(), items, round(tot, 2), left(btrim(coalesce(p_supplier, '')), 60), left(btrim(coalesce(p_ref, '')), 60),
            left(btrim(coalesce(p_note, '')), 200), left(coalesce(p_reason, ''), 60), left(coalesce(p_by_name, ''), 80), public.uid())
    returning * into m;
  return m;
end $$;

-- ---------------------------------------------------------------------
-- Server-only actions (online payments, supabase/functions/hitpay). Not callable from the app.
-- ---------------------------------------------------------------------

-- the customer didn't pay: void the sale and put its items back in stock; returns the old `pay`
create or replace function public.pm_cancel_sale(p_ws text, p_sale text, p_by text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s sales; m payment_methods; it jsonb; old jsonb;
begin
  select * into s from sales where id = p_sale and workspace_id = p_ws for update;
  if not found then raise exception 'That sale no longer exists.'; end if;
  old := coalesce(s.pay, '{}'::jsonb);
  if old->>'status' = 'paid' then raise exception 'The customer already paid. Ask an owner to void it and refund it in HitPay.'; end if;
  if s.voided is not null then return old; end if;
  select * into m from payment_methods where id = s.method_id;
  if m.kind is distinct from 'online' then raise exception 'Only online payments can be cancelled here.'; end if;
  for it in select value from jsonb_array_elements(s.items) loop
    if coalesce(it->>'pid', '') <> '' then
      update products set stock = round(stock + (it->>'qty')::numeric, 2) where id = it->>'pid' and workspace_id = p_ws and stock is not null;
    end if;
  end loop;
  update sales set voided = jsonb_build_object('reason', 'Online payment cancelled', 'ts', ms_now(), 'by', left(coalesce(p_by, ''), 80)),
    unpaid = false, pay = coalesce(pay, '{}'::jsonb) || jsonb_build_object('status', 'cancelled', 'qr', null)
    where id = p_sale;
  return old;
end $$;

-- a webhook event: marks the sale paid (only when the amount covers it) or failed
create or replace function public.pm_payment_event(p_ws text, p_sale text, p_failed boolean, p_amount bigint, p_payment_id text,
  p_channel text, p_fee numeric, p_net numeric, p_error text) returns void
language plpgsql security definer set search_path = public as $$
declare s sales; want bigint;
begin
  select * into s from sales where id = p_sale and workspace_id = p_ws for update;
  if not found or s.pay->>'status' = 'paid' then return; end if;   -- the same payment may be reported more than once
  if p_failed then
    if s.pay->>'status' = 'awaiting' then
      update sales set pay = pay || jsonb_build_object('status', 'failed', 'error', left(coalesce(p_error, 'Payment failed'), 200)) where id = p_sale;
    end if;
    return;
  end if;
  want := round(s.total * 100);
  if p_amount is not null and p_amount < want then
    update sales set pay = coalesce(pay, '{}'::jsonb) || jsonb_build_object('status', 'failed',
      'error', format('HitPay received %s, less than the sale''s %s. Check it in HitPay.', to_char(p_amount / 100.0, 'FM999999990.00'), to_char(want / 100.0, 'FM999999990.00')))
      where id = p_sale;
    return;
  end if;
  update sales set
    pay = coalesce(pay, '{}'::jsonb) || jsonb_build_object('status', 'paid', 'paidTs', ms_now(), 'paymentId', p_payment_id, 'channel', p_channel,
            'fee', p_fee, 'net', p_net, 'qr', null, 'afterVoid', s.voided is not null),
    ref = coalesce(s.ref, p_payment_id)
    where id = p_sale;
end $$;

-- who may call what
-- (each action checks uid() itself, so calling one without signing in does nothing)
-- Only BentaLog's own functions are locked down here. Other functions in this schema (yours, or from an earlier setup)
-- get back the default access an earlier version of this file took from them: a security rule that calls one of them
-- would otherwise fail with "permission denied for function …".
do $$
declare r record;
  ours constant text[] := array['ms_now', 'plain', 'firebase_project', 'uid', 'is_member', 'is_owner', 'in_shop', 'new_code',
    'create_workspace', 'join_workspace', 'new_join_code', 'touch_member', 'record_sale', 'void_sale', 'move_stock',
    'pm_cancel_sale', 'pm_payment_event', 'members_guard', 'claim_my_shops'];
begin
  for r in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind in ('f', 'p') loop
    begin
      if r.proname = any(ours) then
        execute format('revoke execute on routine %s from public, anon, authenticated', r.sig);
      else
        execute format('grant execute on routine %s to public', r.sig);
      end if;
    exception when insufficient_privilege then
      raise notice 'Left access to % unchanged (it belongs to another role)', r.sig;
    end;
  end loop;
end $$;
grant execute on function public.ms_now(), public.plain(text), public.firebase_project(), public.uid(),
  public.is_member(text), public.is_owner(text), public.in_shop(text),
  public.create_workspace(text, text, text, jsonb), public.join_workspace(text), public.new_join_code(text), public.touch_member(text),
  public.record_sale(text, text, jsonb, text, numeric, text, text, bigint, boolean, text),
  public.void_sale(text, text, text),
  public.move_stock(text, text, text, jsonb, text, text, text, text, boolean, text),
  public.claim_my_shops() to anon, authenticated;
grant execute on function public.pm_cancel_sale(text, text, text), public.pm_payment_event(text, text, boolean, bigint, text, text, numeric, numeric, text) to service_role;

-- ---------------------------------------------------------------------
-- Live updates: every phone sees changes as they happen (Supabase Realtime, filtered by the policies above)
-- ---------------------------------------------------------------------

do $$ declare t text; begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['workspaces', 'members', 'stores', 'payment_methods', 'products', 'sales', 'stock_moves', 'closings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Product photos (Supabase Storage)
-- Files: product-photos/{shop}/{product}/{random}.webp. Owners add and remove them; pictures only, up to 2 MB.
-- The bucket is public-read so photos load fast and cache well: each file name is random and
-- only shop members ever see the links. Don't use product photos for anything private.
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-photos', 'product-photos', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
  on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Rules for this bucket from an earlier setup would add access next to the ones below (or fail and block uploads): remove them.
do $$ declare r record; begin
  for r in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
           and policyname not like 'product photos:%'
           and coalesce(qual, '') || ' ' || coalesce(with_check, '') like '%product-photos%' loop
    execute format('drop policy %I on storage.objects', r.policyname);
    raise notice 'Removed the earlier photo storage rule "%"', r.policyname;
  end loop;
end $$;
drop policy if exists "product photos: members read" on storage.objects;
drop policy if exists "product photos: owners add" on storage.objects;
drop policy if exists "product photos: owners remove" on storage.objects;
create policy "product photos: members read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'product-photos' and public.is_member((storage.foldername(name))[1]));
create policy "product photos: owners add" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'product-photos' and public.is_owner((storage.foldername(name))[1])
    and name ~ '^[^/]+/[^/]+/[a-z0-9]{8,40}[.](webp|jpg|png)$');
create policy "product photos: owners remove" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'product-photos' and public.is_owner((storage.foldername(name))[1]));

-- ---------------------------------------------------------------------
-- Upgrading from the earlier Supabase version: copy its data (old_* tables, renamed at the top) into the new tables.
-- Runs only while the new tables are still empty, so running this file again never copies twice.
-- When everything looks right in the app, the old_* tables can be deleted in Table Editor.
-- ---------------------------------------------------------------------

do $$
declare n int;
begin
  if to_regclass('public.old_workspaces') is null or exists (select 1 from public.workspaces) then return; end if;

  if to_regclass('public.old_profiles') is not null then
    insert into public.profiles (id, name, email, avatar)
      select id, left(coalesce(full_name, ''), 80), email, case when avatar_url ~ '^https://' and char_length(avatar_url) < 2000 then avatar_url end
      from public.old_profiles where id in (select id from auth.users)
      on conflict (id) do nothing;
  end if;

  insert into public.workspaces (id, name, settings, join_code, created_by, created_at)
    select id::text, left(coalesce(nullif(btrim(name), ''), 'Shop'), 60), coalesce(settings, '{}'::jsonb), join_code, created_by,
           (extract(epoch from created_at) * 1000)::bigint
    from public.old_workspaces;
  get diagnostics n = row_count;

  if to_regclass('public.old_members') is not null then
    insert into public.members (workspace_id, user_id, role, status, name, email, avatar, last_seen, created_at)
      select m.workspace_id::text, m.user_id, m.role, m.status, left(coalesce(p.full_name, ''), 80), coalesce(p.email, ''),
             case when p.avatar_url ~ '^https://' and char_length(p.avatar_url) < 2000 then p.avatar_url end,
             (extract(epoch from m.last_seen) * 1000)::bigint, (extract(epoch from m.created_at) * 1000)::bigint
      from public.old_members m left join public.old_profiles p on p.id = m.user_id
      where m.user_id in (select id from auth.users);
  end if;

  if to_regclass('public.old_stores') is not null then
    insert into public.stores (id, workspace_id, name, prefix, seq, created_at)
      select id::text, workspace_id::text, left(coalesce(nullif(btrim(name), ''), 'Store'), 40), prefix, greatest(seq, 0),
             (extract(epoch from created_at) * 1000)::bigint
      from public.old_stores;
  end if;

  if to_regclass('public.old_payment_methods') is not null then
    insert into public.payment_methods (id, workspace_id, name, kind, active, created_at)
      select id::text, workspace_id::text, left(coalesce(nullif(btrim(name), ''), 'Method'), 40), kind, active,
             (extract(epoch from created_at) * 1000)::bigint
      from public.old_payment_methods;
  end if;

  if to_regclass('public.old_products') is not null then
    insert into public.products (id, workspace_id, store_id, name, category, sku, price, unit, step, stock, active, created_at)
      select id::text, workspace_id::text, store_id::text, left(coalesce(nullif(btrim(name), ''), 'Product'), 100),
             left(coalesce(category, ''), 40), left(coalesce(sku, ''), 40), greatest(price, 0),
             coalesce(nullif(left(regexp_replace(coalesce(unit, ''), '[<>"''&]', '', 'g'), 12), ''), 'pc'),
             case when step > 0 then step else 1 end, case when stock < 0 then 0 else stock end, active,
             (extract(epoch from created_at) * 1000)::bigint
      from public.old_products;
  end if;

  if to_regclass('public.old_sales') is not null then
    insert into public.sales (id, workspace_id, store_id, receipt_no, ts, items, total, method_id, tendered, customer, ref, late,
                              recorded_ts, paid_ts, voided, unpaid, by_name, by_user)
      select s.id::text, s.workspace_id::text, s.store_id::text, left(regexp_replace(s.receipt_no, '[<>"''&]', '', 'g'), 40),
             (extract(epoch from s.ts) * 1000)::bigint,
             case when jsonb_typeof(s.items) = 'array' then s.items else '[]'::jsonb end, s.total, s.method_id::text, s.tendered,
             left(s.customer, 60), left(s.ref, 60), coalesce(s.late, false),
             (extract(epoch from coalesce(s.recorded_at, s.ts)) * 1000)::bigint, (extract(epoch from s.paid_at) * 1000)::bigint,
             case when s.voided is null then null
                  when coalesce(s.voided->>'ts', '') ~ '^[0-9]+$' then s.voided
                  when s.voided ? 'ts' then s.voided || jsonb_build_object('ts', (extract(epoch from (s.voided->>'ts')::timestamptz) * 1000)::bigint)
                  else s.voided end,
             pm.kind = 'credit' and s.paid_at is null and s.voided is null,
             left(coalesce(s.by_name, ''), 80), case when s.by_user in (select id from auth.users) then s.by_user end
      from public.old_sales s left join public.old_payment_methods pm on pm.id = s.method_id;
  end if;

  if to_regclass('public.old_closings') is not null then
    insert into public.closings (id, workspace_id, store_id, day, expected, counted, diff, by_name, created_at)
      select store_id::text || '_' || day::text, workspace_id::text, store_id::text, day::text, expected, counted, diff, coalesce(by_name, ''),
             (extract(epoch from created_at) * 1000)::bigint
      from public.old_closings
      on conflict (id) do nothing;
  end if;

  -- receipt numbers continue after the highest one each business already used
  update public.stores st set seq = greatest(st.seq, x.top)
    from (select store_id, max(nullif(substring(receipt_no from '-([0-9]+)$'), '')::int) as top from public.sales group by store_id) x
    where x.store_id = st.id and x.top is not null;

  raise notice 'Copied % shop(s) from the earlier version. The old_* tables can be deleted once the app looks right.', n;
end $$;
