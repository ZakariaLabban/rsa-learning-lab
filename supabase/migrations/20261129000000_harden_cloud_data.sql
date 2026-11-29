-- A share link can be created even when the sender of the insert gives no id.
alter table public.shared_keys alter column id set default gen_random_uuid();

-- The same key id may exist in two accounts, for example after the same guest data
-- is imported into both. Ownership stays enforced by row-level security.
alter table public.public_keys
  drop constraint public_keys_pkey,
  add constraint public_keys_pkey primary key (user_id, id);
alter table public.contacts
  drop constraint contacts_pkey,
  add constraint contacts_pkey primary key (user_id, id);

-- A stored key never changes its numbers. A share link also keeps its address and
-- name, and stays revoked once revoked.
create function public.freeze_key_material()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  before jsonb := pg_catalog.to_jsonb(old);
  after jsonb := pg_catalog.to_jsonb(new);
begin
  if new.n is distinct from old.n
    or new.e is distinct from old.e
    or new.fingerprint is distinct from old.fingerprint then
    raise exception 'the numbers of a stored key cannot be changed' using errcode = 'check_violation';
  end if;
  if tg_table_name = 'shared_keys' then
    if (after->>'slug') is distinct from (before->>'slug')
      or (after->>'name') is distinct from (before->>'name') then
      raise exception 'a share link cannot be changed' using errcode = 'check_violation';
    end if;
    if (before->>'revoked_at') is not null and (after->>'revoked_at') is null then
      raise exception 'a revoked share link cannot be restored' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.freeze_key_material() from public, anon, authenticated;
create trigger freeze_key_material before update on public.public_keys
  for each row execute function public.freeze_key_material();
create trigger freeze_key_material before update on public.contacts
  for each row execute function public.freeze_key_material();
create trigger freeze_key_material before update on public.shared_keys
  for each row execute function public.freeze_key_material();

-- Deleted and revoked rows are kept, so they need a limit too: 1000 rows of each
-- kind per account in total, on top of the limits on active rows.
create or replace function public.enforce_user_row_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_limit integer;
  total_limit constant integer := 1000;
  active_count bigint;
  total_count bigint;
  active_predicate text;
  active_column text;
begin
  if tg_table_name = 'public_keys' then
    row_limit := 100;
    active_predicate := 'deleted_at is null';
    active_column := 'deleted_at';
  elsif tg_table_name = 'contacts' then
    row_limit := 500;
    active_predicate := 'deleted_at is null';
    active_column := 'deleted_at';
  elsif tg_table_name = 'shared_keys' then
    row_limit := 100;
    active_predicate := 'revoked_at is null';
    active_column := 'revoked_at';
  else
    raise exception 'row limit is not configured for %', tg_table_name;
  end if;

  if tg_op = 'INSERT' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 0));
    execute pg_catalog.format('select count(*) from public.%I where user_id = $1', tg_table_name)
      into total_count using new.user_id;
    if total_count >= total_limit then
      raise exception 'per-user limit of % stored % rows reached', total_limit, tg_table_name
        using errcode = 'check_violation';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if (to_jsonb(old)->>active_column) is null then
      return new;
    end if;
  end if;
  if (to_jsonb(new)->>active_column) is not null then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 0));
  execute pg_catalog.format(
    'select count(*) from public.%I where user_id = $1 and %s',
    tg_table_name,
    active_predicate
  ) into active_count using new.user_id;
  if active_count >= row_limit then
    raise exception 'per-user limit of % active % rows reached', row_limit, tg_table_name
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
