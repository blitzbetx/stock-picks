-- Stock Picks database. Paste the whole file into Supabase > SQL Editor > Run.
-- It runs as one transaction: if anything fails, nothing is changed.
begin;

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------- tables ----------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  monthly_email boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index profiles_username_key on public.profiles (lower(username));

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 50),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  start_date date not null,
  end_date date check (end_date > start_date),
  created_by uuid references auth.users (id) on delete set null,
  finalized_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user on public.group_members (user_id);

create table public.assets (
  id bigint generated always as identity primary key,
  symbol text not null unique,
  local_ticker text not null,
  name text not null,
  aliases text not null default '',
  category text not null check (category in ('us','ireland','uk','crypto','commodity','etf')),
  exchange text not null,
  country text not null,
  currency text,
  status text not null default 'pending' check (status in ('pending','active','hidden','delisted')),
  popular_rank int,
  market_cap_usd numeric,
  source text not null,
  last_seen_at timestamptz,
  last_checked_at timestamptz,
  search_text text generated always as
    (lower(symbol || ' ' || local_ticker || ' ' || name || ' ' || aliases)) stored
);
create index assets_browse on public.assets (category, status, market_cap_usd desc nulls last);

create table public.asset_prices (
  asset_id bigint primary key references public.assets (id),
  price numeric not null check (price > 0),
  price_date date not null,
  currency text not null,
  stale boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Slot can only be 1 or 2 and is part of the key, so a third pick is impossible.
create table public.picks (
  group_id uuid not null,
  user_id uuid not null,
  slot smallint not null check (slot in (1, 2)),
  asset_id bigint not null references public.assets (id),
  picked_at timestamptz not null default now(),
  start_price numeric check (start_price > 0),
  start_price_date date,
  start_provisional boolean not null default false,
  latest_price numeric check (latest_price > 0),
  latest_price_date date,
  price_currency text,
  dividends numeric not null default 0 check (dividends >= 0),
  pct numeric,
  pct_div numeric,
  stale boolean not null default false,
  primary key (group_id, user_id, slot),
  unique (group_id, user_id, asset_id),
  foreign key (group_id, user_id) references public.group_members (group_id, user_id) on delete cascade
);
create index picks_asset on public.picks (asset_id);

create table public.score_snapshots (
  group_id uuid not null,
  user_id uuid not null,
  snap_date date not null,
  score numeric,
  score_div numeric,
  rank int,
  rank_div int,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id, snap_date),
  foreign key (group_id, user_id) references public.group_members (group_id, user_id) on delete cascade
);

create table public.ticker_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  ticker text not null check (ticker ~ '^[A-Z0-9][A-Z0-9.=^-]{0,14}$'),
  status text not null default 'pending' check (status in ('pending','added','exists','rejected')),
  message text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create unique index ticker_requests_one_pending on public.ticker_requests (user_id, ticker) where status = 'pending';

-- One row per user, group and month: this key is what stops duplicate emails.
create table public.email_log (
  user_id uuid not null references public.profiles (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  status text not null default 'sending' check (status in ('sending','sent','failed')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (user_id, group_id, month)
);

create table public.job_runs (
  id bigint generated always as identity primary key,
  job text not null,
  status text not null default 'running' check (status in ('running','success','partial','failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  details jsonb not null default '{}'
);

create table public.join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index join_attempts_recent on public.join_attempts (user_id, attempted_at);

-- ---------- helpers ----------

create function private.lock_time(d date) returns timestamptz
language sql stable set search_path = '' as
$$ select d::timestamp at time zone 'Europe/Dublin' $$;

create function private.is_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.group_members m
   where m.group_id = gid and m.user_id = auth.uid()) $$;

create function private.is_locked(gid uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.groups g
   where g.id = gid and now() >= private.lock_time(g.start_date)) $$;

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username) values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'username'), ''),
             'player_' || substr(replace(new.id::text, '-', ''), 1, 10)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------- row level security ----------

alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.assets enable row level security;
alter table public.asset_prices enable row level security;
alter table public.picks enable row level security;
alter table public.score_snapshots enable row level security;
alter table public.ticker_requests enable row level security;
alter table public.email_log enable row level security;
alter table public.job_runs enable row level security;
alter table public.join_attempts enable row level security;

create policy "read own profile" on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "read my groups" on public.groups for select to authenticated
  using (private.is_member(id));
create policy "read members of my groups" on public.group_members for select to authenticated
  using (private.is_member(group_id));
create policy "read usable assets" on public.assets for select to authenticated
  using (status in ('active','delisted'));
create policy "read prices" on public.asset_prices for select to authenticated using (true);
create policy "read own picks, others after lock" on public.picks for select to authenticated
  using (user_id = (select auth.uid())
         or (private.is_member(group_id) and private.is_locked(group_id)));
create policy "read scores in my groups" on public.score_snapshots for select to authenticated
  using (private.is_member(group_id));
create policy "read own ticker requests" on public.ticker_requests for select to authenticated
  using (user_id = (select auth.uid()));
-- email_log, job_runs and join_attempts have no policies, so players can't read them.

-- ---------- functions the website calls ----------

create function public.username_available(name text) returns boolean
language sql stable security definer set search_path = '' as
$$ select name ~ '^[A-Za-z0-9_]{3,20}$'
   and not exists (select 1 from public.profiles p where lower(p.username) = lower(name)) $$;

create function public.create_group(p_name text, p_start date, p_end date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea; new_code text; gid uuid;
begin
  if uid is null then raise exception 'Please log in first.'; end if;
  p_name := trim(coalesce(p_name, ''));
  if char_length(p_name) not between 2 and 50 then
    raise exception 'Group name must be 2 to 50 characters.'; end if;
  if p_start is null or p_start <= (now() at time zone 'Europe/Dublin')::date then
    raise exception 'The start date must be tomorrow or later.'; end if;
  if p_end is not null and p_end <= p_start then
    raise exception 'The end date must be after the start date.'; end if;
  if (select count(*) from public.groups g where g.created_by = uid) >= 20 then
    raise exception 'You can create up to 20 groups.'; end if;
  loop
    bytes := uuid_send(gen_random_uuid());
    new_code := '';
    for i in 0..5 loop
      new_code := new_code || substr(alphabet, get_byte(bytes, i) % 32 + 1, 1);
    end loop;
    insert into public.groups (name, code, start_date, end_date, created_by)
      values (p_name, new_code, p_start, p_end, uid)
      on conflict (code) do nothing returning id into gid;
    exit when gid is not null;
  end loop;
  insert into public.group_members (group_id, user_id) values (gid, uid);
  return jsonb_build_object('id', gid, 'code', new_code);
end $$;

-- Returns {error} instead of raising for a wrong code, so the attempt is recorded.
create function public.join_group(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); g public.groups;
begin
  if uid is null then raise exception 'Please log in first.'; end if;
  if (select count(*) from public.join_attempts a
      where a.user_id = uid and a.attempted_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('error', 'Too many wrong codes. Try again in an hour.'); end if;
  select * into g from public.groups
    where code = upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')) for share;
  if g.id is null then
    insert into public.join_attempts (user_id) values (uid);
    return jsonb_build_object('error', 'That code doesn''t match a group. Check it and try again.');
  end if;
  if exists (select 1 from public.group_members m where m.group_id = g.id and m.user_id = uid) then
    return jsonb_build_object('id', g.id, 'already', true); end if;
  if clock_timestamp() >= private.lock_time(g.start_date) then
    return jsonb_build_object('error', 'This competition has already started, so joining is closed.'); end if;
  insert into public.group_members (group_id, user_id) values (g.id, uid);
  return jsonb_build_object('id', g.id);
end $$;

create function public.set_picks(p_group uuid, p_assets bigint[]) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); g public.groups; n int := coalesce(array_length(p_assets, 1), 0);
begin
  if uid is null or not private.is_member(p_group) then
    raise exception 'You are not in this group.'; end if;
  select * into g from public.groups where id = p_group for share;
  -- Serialise one player's saves, so two open tabs can't interleave.
  perform 1 from public.group_members where group_id = p_group and user_id = uid for update;
  if clock_timestamp() >= private.lock_time(g.start_date) then
    raise exception 'Picks are locked because the competition has started.'; end if;
  if n not between 1 and 2 then raise exception 'Choose 1 or 2 assets.'; end if;
  if (select count(distinct a.id) from public.assets a
      where a.id = any (p_assets) and a.status = 'active') <> n then
    raise exception 'Choose different assets that are available.'; end if;
  delete from public.picks where group_id = p_group and user_id = uid;
  insert into public.picks (group_id, user_id, slot, asset_id)
    select p_group, uid, t.ord, t.aid from unnest(p_assets) with ordinality t (aid, ord);
end $$;

create function public.search_assets(q text default '', cat text default null, lim int default 30)
returns table (id bigint, symbol text, name text, category text, exchange text, country text, currency text)
language sql stable security definer set search_path = '' as $$
  with input as (
    select lower(trim(regexp_replace(left(coalesce(q, ''), 60), '\s+', ' ', 'g'))) as s
  ), pat as (
    select s, replace(replace(replace(s, '\', '\\'), '%', '\%'), '_', '\_') as e from input
  ), hits as (
    select a.*, pat.s, case
      when pat.s = '' then 0
      when lower(a.symbol) = pat.s or lower(a.local_ticker) = pat.s
        or pat.s = any (string_to_array(lower(a.aliases), ', ')) then 0
      when lower(a.name) like pat.e || '%' then 1
      when lower(a.name) like '% ' || pat.e || '%' then 2
      when lower(a.symbol) like pat.e || '%' then 3
      when a.search_text like all
        (select '%' || w || '%' from unnest(string_to_array(pat.e, ' ')) w) then 4
      when char_length(pat.s) >= 4
        and extensions.word_similarity(pat.s, a.search_text) >= 0.5 then 5
      end as tier
    from public.assets a cross join pat
    where a.status = 'active' and (cat is null or a.category = cat)
      and (pat.s <> '' or cat is not null or a.popular_rank is not null)
  )
  select h.id, h.symbol, h.name, h.category, h.exchange, h.country, h.currency
  from hits h where h.tier is not null and auth.uid() is not null
  order by h.tier,
    case when h.tier = 5 then -extensions.word_similarity(h.s, h.search_text) end,
    h.popular_rank nulls last, h.market_cap_usd desc nulls last, h.symbol
  limit least(greatest(lim, 1), 50)
$$;

create function public.request_ticker(p_ticker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t text := upper(trim(coalesce(p_ticker, '')));
begin
  if uid is null then raise exception 'Please log in first.'; end if;
  if t !~ '^[A-Z0-9][A-Z0-9.=^-]{0,14}$' then
    raise exception 'Enter a Yahoo Finance ticker, such as AAPL or RYA.IR.'; end if;
  if exists (select 1 from public.assets a where a.symbol = t and a.status = 'active') then
    return jsonb_build_object('status', 'exists'); end if;
  if (select count(*) from public.ticker_requests r
      where r.user_id = uid and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'You can request up to 10 tickers a day.'; end if;
  insert into public.ticker_requests (user_id, ticker) values (uid, t) on conflict do nothing;
  return jsonb_build_object('status', 'pending');
end $$;

create function private.last_updated() returns timestamptz
language sql stable security definer set search_path = '' as
$$ select max(finished_at) from public.job_runs where job = 'daily' and status in ('success','partial') $$;

create function public.my_groups() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id, 'name', g.name, 'code', g.code, 'start_date', g.start_date, 'end_date', g.end_date,
    'locks_at', private.lock_time(g.start_date), 'locked', now() >= private.lock_time(g.start_date),
    'finalized', g.finalized_at is not null,
    'players', (select count(*) from public.group_members x where x.group_id = g.id),
    'picks', (select count(*) from public.picks p where p.group_id = g.id and p.user_id = m.user_id),
    'rank', s.rank, 'score', s.score) order by g.finalized_at nulls first, g.start_date desc, g.name), '[]')
  from public.group_members m join public.groups g on g.id = m.group_id
  left join lateral (select rank, score from public.score_snapshots s
    where s.group_id = g.id and s.user_id = m.user_id order by snap_date desc limit 1) s on true
  where m.user_id = auth.uid()
$$;

create function public.group_view(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); g public.groups; is_open boolean; d1 date; d2 date; players jsonb;
begin
  if not private.is_member(p_group) then raise exception 'Group not found.'; end if;
  select * into g from public.groups where id = p_group;
  is_open := now() < private.lock_time(g.start_date);
  select max(snap_date) into d1 from public.score_snapshots where group_id = p_group;
  select max(snap_date) into d2 from public.score_snapshots where group_id = p_group and snap_date < d1;
  select jsonb_agg(jsonb_build_object(
    'username', p.username, 'is_me', m.user_id = uid, 'joined_at', m.joined_at,
    'pick_count', (select count(*) from public.picks k where k.group_id = p_group and k.user_id = m.user_id),
    'score', s.score, 'score_div', s.score_div, 'rank', s.rank, 'rank_div', s.rank_div,
    'prev_rank', o.rank, 'prev_rank_div', o.rank_div,
    'picks', case when is_open and m.user_id <> uid then null else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'slot', k.slot, 'asset_id', a.id, 'symbol', a.symbol, 'name', a.name, 'category', a.category,
        'exchange', a.exchange, 'country', a.country, 'currency', coalesce(k.price_currency, a.currency),
        'delisted', a.status = 'delisted',
        'start_price', k.start_price, 'start_price_date', k.start_price_date,
        'start_provisional', k.start_provisional, 'latest_price', k.latest_price,
        'latest_price_date', k.latest_price_date, 'dividends', k.dividends,
        'pct', k.pct, 'pct_div', k.pct_div, 'stale', k.stale) order by k.slot), '[]')
      from public.picks k join public.assets a on a.id = k.asset_id
      where k.group_id = p_group and k.user_id = m.user_id) end
    ) order by m.joined_at, p.username) into players
  from public.group_members m join public.profiles p on p.id = m.user_id
  left join public.score_snapshots s on s.group_id = p_group and s.user_id = m.user_id and s.snap_date = d1
  left join public.score_snapshots o on o.group_id = p_group and o.user_id = m.user_id and o.snap_date = d2
  where m.group_id = p_group;
  return jsonb_build_object('id', g.id, 'name', g.name, 'code', g.code,
    'start_date', g.start_date, 'end_date', g.end_date, 'locks_at', private.lock_time(g.start_date),
    'locked', not is_open, 'finalized', g.finalized_at is not null, 'server_now', now(),
    'snap_date', d1, 'last_updated', private.last_updated(), 'players', players);
end $$;

create function public.group_history(p_group uuid)
returns table (username text, is_me boolean, snap_date date, score numeric, score_div numeric)
language sql stable security definer set search_path = '' as $$
  select p.username, s.user_id = auth.uid(), s.snap_date, s.score, s.score_div
  from public.score_snapshots s join public.profiles p on p.id = s.user_id
  where s.group_id = p_group and private.is_member(p_group) and s.score is not null
  order by s.snap_date, p.username
$$;

-- ---------- permissions ----------
-- Start from nothing, then grant only what is needed.

revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles, public.groups, public.group_members, public.assets,
  public.asset_prices, public.picks, public.score_snapshots, public.ticker_requests to authenticated;
grant update (username, monthly_email) on public.profiles to authenticated;
grant execute on function private.is_member(uuid), private.is_locked(uuid) to authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.create_group(text, date, date), public.join_group(text),
  public.set_picks(uuid, bigint[]), public.search_assets(text, text, int),
  public.request_ticker(text), public.my_groups(), public.group_view(uuid),
  public.group_history(uuid) to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema private to service_role;

commit;
