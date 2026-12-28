-- Dex Binder collections. People sign in with Supabase logins that the owner creates under Authentication > Users,
-- as name@dexbinder.michaelbwebber.com. The site adds that ending, so people only type the name.
-- The table is in its own schema, which the browser can't reach; it calls the two functions in public.
create schema if not exists dexbinder;
revoke all on schema dexbinder from public;

create table dexbinder.collections (
  user_id  uuid not null references auth.users (id) on delete cascade,
  card_id  text not null check (card_id ~ '^[A-Za-z0-9-]{1,40}$'),
  added_at timestamptz not null default now(),
  primary key (user_id, card_id)
);
alter table dexbinder.collections enable row level security;

-- The signed-in person's cards.
create function public.dexbinder_cards_get() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(card_id), '{}') from dexbinder.collections where user_id = (select auth.uid());
$$;

create function public.dexbinder_cards_put(add_ids text[], remove_ids text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not signed in'; end if;
  if coalesce(cardinality(add_ids), 0) > 6000 or coalesce(cardinality(remove_ids), 0) > 6000 then raise exception 'too many cards'; end if;
  delete from dexbinder.collections where user_id = me and card_id = any (remove_ids);
  insert into dexbinder.collections (user_id, card_id) select distinct me, x from unnest(add_ids) x on conflict do nothing;
  if (select count(*) from dexbinder.collections where user_id = me) > 6000 then raise exception 'too many cards'; end if;
end $$;

-- For the owner, in the SQL editor: select dexbinder.reset_password('name', 'a temporary password');
-- Signs the person out everywhere; they choose their own password when they next sign in. Only touches Dex Binder logins.
create function dexbinder.reset_password(login_name text, temporary_password text) returns text
language plpgsql set search_path = '' as $$
declare u uuid;
begin
  if coalesce(length(temporary_password), 0) < 8 then return 'Use a temporary password of at least 8 characters.'; end if;
  update auth.users set encrypted_password = extensions.crypt(temporary_password, extensions.gen_salt('bf', 10)),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}') - 'pw_set', updated_at = now()
    where email = lower(login_name) || '@dexbinder.michaelbwebber.com' returning id into u;
  if u is null then return 'There is no Dex Binder login with that name.'; end if;
  delete from auth.sessions where user_id = u;
  return 'Done. Send them the temporary password.';
end $$;

revoke all on dexbinder.collections from public, anon, authenticated;
revoke all on function dexbinder.reset_password(text, text) from public, anon, authenticated;
revoke all on function public.dexbinder_cards_get(), public.dexbinder_cards_put(text[], text[]) from public, anon;
grant execute on function public.dexbinder_cards_get(), public.dexbinder_cards_put(text[], text[]) to authenticated;
