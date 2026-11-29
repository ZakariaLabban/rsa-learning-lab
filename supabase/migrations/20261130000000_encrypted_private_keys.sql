-- A signed-in user may save a private key online, but only as text their browser
-- encrypted with their own password. The server never gets the password or a readable key.
create table public.encrypted_keys (
  user_id uuid not null references auth.users (id) on delete cascade,
  fingerprint text not null,
  salt text not null,
  iv text not null,
  ciphertext text not null,
  iterations integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, fingerprint),
  constraint encrypted_keys_fingerprint_valid check (fingerprint ~ '^[0-9a-f]{64}$'),
  constraint encrypted_keys_salt_valid check (salt ~ '^[A-Za-z0-9+/]{22}==$'),
  constraint encrypted_keys_iv_valid check (iv ~ '^[A-Za-z0-9+/]{16}$'),
  constraint encrypted_keys_ciphertext_valid check (
    char_length(ciphertext) between 24 and 8000 and ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$'
  ),
  constraint encrypted_keys_iterations_valid check (iterations between 600000 and 10000000)
);

create function public.prepare_encrypted_key()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 0));
    -- saving the same key again replaces it, so that row is not counted
    if (
      select count(*) from public.encrypted_keys
      where user_id = new.user_id and fingerprint <> new.fingerprint
    ) >= 100 then
      raise exception 'per-user limit of 100 saved private keys reached'
        using errcode = 'check_violation';
    end if;
    new.created_at := pg_catalog.clock_timestamp();
  else
    new.created_at := old.created_at;
  end if;
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;
revoke all on function public.prepare_encrypted_key() from public, anon, authenticated;

-- the same "cloud writes are allowed" guard as the other tables, run first
create trigger a_cloud_write_guard before insert or update on public.encrypted_keys
  for each row execute function public.require_cloud_writes_enabled();
create trigger encrypted_keys_prepare before insert or update on public.encrypted_keys
  for each row execute function public.prepare_encrypted_key();

alter table public.encrypted_keys enable row level security;
create policy "owners can read their saved keys" on public.encrypted_keys
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owners can save keys" on public.encrypted_keys
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owners can replace saved keys" on public.encrypted_keys
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
-- really removed, not only marked as deleted
create policy "owners can delete saved keys" on public.encrypted_keys
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.encrypted_keys from public, anon, authenticated;
grant select, insert, update, delete on public.encrypted_keys to authenticated;

create or replace function public.delete_my_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := (select auth.uid());
begin
  if owner_id is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;

  update public.profiles
    set sync_enabled = false, data_deleted_at = pg_catalog.clock_timestamp()
    where user_id = owner_id;
  if not found then
    raise exception 'cloud profile missing' using errcode = 'P0002';
  end if;
  delete from public.encrypted_keys where user_id = owner_id;
  delete from public.shared_keys where user_id = owner_id;
  delete from public.exam_progress where user_id = owner_id;
  delete from public.contacts where user_id = owner_id;
  delete from public.public_keys where user_id = owner_id;
end;
$$;
