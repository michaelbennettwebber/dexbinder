-- Dex Binder collections. There are no accounts: a random 32-character key opens a collection, and only its hash is stored.
-- Nobody can read the tables directly; the site goes through the functions below. Run once in the Supabase SQL editor.
create table if not exists public.dexbinder_binders (
  id         bigint generated always as identity primary key,
  key_hash   bytea not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.dexbinder_cards (
  binder_id bigint not null references public.dexbinder_binders (id) on delete cascade,
  card_id   text not null check (card_id ~ '^[A-Za-z0-9-]{1,40}$'),
  added_at  timestamptz not null default now(),
  primary key (binder_id, card_id)
);
alter table public.dexbinder_binders enable row level security;
alter table public.dexbinder_cards enable row level security;
revoke all on public.dexbinder_binders, public.dexbinder_cards from public, anon, authenticated;

-- The cards in a collection, or null when the key doesn't open one.
create or replace function public.dexbinder_load(k text) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce((select array_agg(c.card_id order by c.card_id) from public.dexbinder_cards c where c.binder_id = b.id), '{}')
  from public.dexbinder_binders b where b.key_hash = pg_catalog.sha256(pg_catalog.convert_to(k, 'UTF8'));
$$;

create or replace function public.dexbinder_save(k text, add_ids text[], remove_ids text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare h bytea := pg_catalog.sha256(pg_catalog.convert_to(k, 'UTF8')); b bigint;
begin
  if k is null or k !~ '^[A-Za-z0-9_-]{32}$' then raise exception 'bad key'; end if;
  if coalesce(cardinality(add_ids), 0) > 6000 or coalesce(cardinality(remove_ids), 0) > 6000 then raise exception 'too many cards'; end if;
  -- Keeps a flood of junk from filling the database that the trackers share.
  if cardinality(add_ids) > 0 and pg_total_relation_size('public.dexbinder_cards') + pg_total_relation_size('public.dexbinder_binders') > 150 * 1024 * 1024 then
    raise exception 'storage is full';
  end if;
  insert into public.dexbinder_binders (key_hash) values (h) on conflict (key_hash) do nothing;
  select id into b from public.dexbinder_binders where key_hash = h for update;
  delete from public.dexbinder_cards where binder_id = b and card_id = any (remove_ids);
  insert into public.dexbinder_cards (binder_id, card_id) select distinct b, x from unnest(add_ids) x on conflict do nothing;
  if (select count(*) from public.dexbinder_cards where binder_id = b) > 6000 then raise exception 'too many cards'; end if;
end $$;

create or replace function public.dexbinder_delete(k text) returns void
language sql security definer set search_path = '' as $$
  delete from public.dexbinder_binders where key_hash = pg_catalog.sha256(pg_catalog.convert_to(k, 'UTF8'));
$$;

revoke all on function public.dexbinder_load(text), public.dexbinder_save(text, text[], text[]), public.dexbinder_delete(text) from public;
grant execute on function public.dexbinder_load(text), public.dexbinder_save(text, text[], text[]), public.dexbinder_delete(text) to anon, authenticated;
