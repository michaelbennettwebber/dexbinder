-- Dex Binder accounts and collections, in a schema of their own. They don't use Supabase Auth, so these logins
-- have nothing to do with any other site's. The browser can't reach the tables; it calls the functions below.
-- Functions answer {"error": "..."} instead of raising, so that failed attempts are still counted.
create schema if not exists dexbinder;
revoke all on schema dexbinder from public;

create table dexbinder.accounts (
  id            bigint generated always as identity primary key,
  username      text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  password_hash text not null,
  recovery_hash bytea not null,
  failures      int not null default 0,
  locked_until  timestamptz,
  created_at    timestamptz not null default now()
);
create unique index accounts_username_key on dexbinder.accounts (lower(username));
create index accounts_created_at_idx on dexbinder.accounts (created_at);
create table dexbinder.sessions (
  token_hash bytea primary key,
  account_id bigint not null references dexbinder.accounts (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index sessions_account_id_idx on dexbinder.sessions (account_id);
create table dexbinder.cards (
  account_id bigint not null references dexbinder.accounts (id) on delete cascade,
  card_id    text not null check (card_id ~ '^[A-Za-z0-9-]{1,40}$'),
  added_at   timestamptz not null default now(),
  primary key (account_id, card_id)
);
alter table dexbinder.accounts enable row level security;
alter table dexbinder.sessions enable row level security;
alter table dexbinder.cards enable row level security;

-- Helpers, not callable from the browser.
create function dexbinder.hash(v text) returns bytea language sql immutable set search_path = '' as
  $$ select pg_catalog.sha256(pg_catalog.convert_to(v, 'UTF8')) $$;
create function dexbinder.who(token text) returns bigint language sql stable set search_path = '' as
  $$ select account_id from dexbinder.sessions where token_hash = dexbinder.hash(token) $$;
create function dexbinder.good_password(p text) returns boolean language sql immutable set search_path = '' as
  $$ select coalesce(length(p) >= 8 and octet_length(p) <= 72, false) $$;
create function dexbinder.new_session(account bigint) returns text language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into dexbinder.sessions (token_hash, account_id) values (dexbinder.hash(t), account);
  delete from dexbinder.sessions where account_id = account and token_hash not in
    (select token_hash from dexbinder.sessions where account_id = account order by created_at desc, token_hash = dexbinder.hash(t) desc limit 20);
  return t;
end $$;
create function dexbinder.new_recovery(account bigint) returns text language plpgsql set search_path = '' as $$
declare raw bytea := extensions.gen_random_bytes(16); c text := ''; begin
  for i in 0..15 loop c := c || substr('ABCDEFGHJKMNPQRSTVWXYZ2345678934', get_byte(raw, i) % 32 + 1, 1) || case when i in (3, 7, 11) then '-' else '' end; end loop;
  update dexbinder.accounts set recovery_hash = dexbinder.hash(replace(c, '-', '')) where id = account;
  return c;
end $$;
-- Ten wrong tries in a row lock an account's sign-in for 15 minutes.
create function dexbinder.failed(account bigint) returns jsonb language plpgsql set search_path = '' as $$
begin
  update dexbinder.accounts set failures = case when failures >= 9 then 0 else failures + 1 end,
    locked_until = case when failures >= 9 then now() + interval '15 minutes' else locked_until end where id = account;
  return '{"error":"wrong"}';
end $$;

create function public.dexbinder_signup(username text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a bigint;
begin
  if username is null or username !~ '^[A-Za-z0-9_]{3,20}$' then return '{"error":"username"}'; end if;
  if not dexbinder.good_password(password) then return '{"error":"password"}'; end if;
  -- Keeps a flood of sign-ups from filling the database.
  if (select count(*) from dexbinder.accounts where created_at > now() - interval '1 hour') >= 200
    or pg_total_relation_size('dexbinder.cards') + pg_total_relation_size('dexbinder.accounts') > 150 * 1024 * 1024 then
    return '{"error":"busy"}';
  end if;
  insert into dexbinder.accounts (username, password_hash, recovery_hash)
    values (dexbinder_signup.username, extensions.crypt(password, extensions.gen_salt('bf', 10)), '\x00') on conflict do nothing returning id into a;
  if a is null then return '{"error":"taken"}'; end if;
  return jsonb_build_object('username', username, 'recovery', dexbinder.new_recovery(a), 'token', dexbinder.new_session(a));
end $$;

create function public.dexbinder_login(username text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a dexbinder.accounts;
begin
  select * into a from dexbinder.accounts x where lower(x.username) = lower(dexbinder_login.username) for update;
  if a.id is null then
    perform extensions.crypt(coalesce(password, ''), extensions.gen_salt('bf', 10)); -- takes as long as a real check
    return '{"error":"wrong"}';
  end if;
  if a.locked_until > now() then return '{"error":"locked"}'; end if;
  if extensions.crypt(coalesce(password, ''), a.password_hash) <> a.password_hash then return dexbinder.failed(a.id); end if;
  update dexbinder.accounts set failures = 0, locked_until = null where id = a.id;
  return jsonb_build_object('username', a.username, 'token', dexbinder.new_session(a.id));
end $$;

-- Sets a new password with the recovery code, signs out every device and gives a fresh code.
create function public.dexbinder_recover(username text, code text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a dexbinder.accounts;
begin
  if not dexbinder.good_password(password) then return '{"error":"password"}'; end if;
  select * into a from dexbinder.accounts x where lower(x.username) = lower(dexbinder_recover.username) for update;
  if a.id is null then return '{"error":"code"}'; end if;
  if a.locked_until > now() then return '{"error":"locked"}'; end if;
  if a.recovery_hash <> dexbinder.hash(upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g'))) then
    perform dexbinder.failed(a.id); return '{"error":"code"}';
  end if;
  update dexbinder.accounts set failures = 0, locked_until = null, password_hash = extensions.crypt(password, extensions.gen_salt('bf', 10)) where id = a.id;
  delete from dexbinder.sessions where account_id = a.id;
  return jsonb_build_object('username', a.username, 'recovery', dexbinder.new_recovery(a.id), 'token', dexbinder.new_session(a.id));
end $$;

-- The signed-in person's cards, or null when the session is over.
create function public.dexbinder_get(token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('username', a.username, 'cards', coalesce((select jsonb_agg(c.card_id) from dexbinder.cards c where c.account_id = a.id), '[]'))
  from dexbinder.accounts a where a.id = dexbinder.who(token);
$$;

create function public.dexbinder_put(token text, add_ids text[], remove_ids text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a bigint := dexbinder.who(token);
begin
  if a is null then return '{"error":"session"}'; end if;
  if coalesce(cardinality(add_ids), 0) > 6000 or coalesce(cardinality(remove_ids), 0) > 6000 then raise exception 'too many cards'; end if;
  perform 1 from dexbinder.accounts where id = a for update;
  delete from dexbinder.cards where account_id = a and card_id = any (remove_ids);
  insert into dexbinder.cards (account_id, card_id) select distinct a, x from unnest(add_ids) x on conflict do nothing;
  if (select count(*) from dexbinder.cards where account_id = a) > 6000 then raise exception 'too many cards'; end if;
  return '{}';
end $$;

create function public.dexbinder_logout(token text) returns void
language sql security definer set search_path = '' as $$ delete from dexbinder.sessions where token_hash = dexbinder.hash(token); $$;

create function public.dexbinder_delete_account(token text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a dexbinder.accounts;
begin
  select * into a from dexbinder.accounts where id = dexbinder.who(token) for update;
  if a.id is null then return '{"error":"session"}'; end if;
  if a.locked_until > now() then return '{"error":"locked"}'; end if;
  if extensions.crypt(coalesce(password, ''), a.password_hash) <> a.password_hash then return dexbinder.failed(a.id); end if;
  delete from dexbinder.accounts where id = a.id;
  return '{}';
end $$;

revoke all on all tables in schema dexbinder from public, anon, authenticated;
revoke all on all functions in schema dexbinder from public, anon, authenticated;
revoke all on function public.dexbinder_signup(text, text), public.dexbinder_login(text, text), public.dexbinder_recover(text, text, text),
  public.dexbinder_get(text), public.dexbinder_put(text, text[], text[]), public.dexbinder_logout(text), public.dexbinder_delete_account(text, text) from public;
grant execute on function public.dexbinder_signup(text, text), public.dexbinder_login(text, text), public.dexbinder_recover(text, text, text),
  public.dexbinder_get(text), public.dexbinder_put(text, text[], text[]), public.dexbinder_logout(text), public.dexbinder_delete_account(text, text) to anon, authenticated;
