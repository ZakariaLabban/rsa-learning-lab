begin;

select plan(14);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
values
  ('77777777-7777-4777-8777-777777777777', 'authenticated', 'authenticated', 'vault-a@example.test', '', now()),
  ('88888888-8888-4888-8888-888888888888', 'authenticated', 'authenticated', 'vault-b@example.test', '', now())
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', true);

select lives_ok($$insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
  values (auth.uid(), repeat('a', 64), repeat('A', 22) || '==', repeat('A', 16), repeat('A', 40), 600000)$$,
  'the owner saves an encrypted key');
select lives_ok($$insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
  values (auth.uid(), repeat('a', 64), repeat('B', 22) || '==', repeat('B', 16), repeat('B', 40), 600000)
  on conflict (user_id, fingerprint) do update
  set salt = excluded.salt, iv = excluded.iv, ciphertext = excluded.ciphertext$$,
  'saving the same key again replaces the copy');
select throws_ok($$insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
  values (auth.uid(), repeat('b', 64), 'short', repeat('A', 16), repeat('A', 40), 600000)$$,
  '23514', null, 'a malformed copy is refused');
select throws_ok($$insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
  values (auth.uid(), repeat('b', 64), repeat('A', 22) || '==', repeat('A', 16), repeat('A', 40), 1000)$$,
  '23514', null, 'a weakly protected copy is refused');
select is((select count(*) from public.encrypted_keys), 1::bigint, 'the owner sees one copy');

select set_config('request.jwt.claim.sub', '88888888-8888-4888-8888-888888888888', true);
select is((select count(*) from public.encrypted_keys), 0::bigint, 'another user sees nothing');
select throws_ok($$insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
  values ('77777777-7777-4777-8777-777777777777', repeat('c', 64), repeat('A', 22) || '==', repeat('A', 16), repeat('A', 40), 600000)$$,
  '42501', null, 'another user cannot write into the account');
delete from public.encrypted_keys;

select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', true);
select is((select count(*) from public.encrypted_keys), 1::bigint, 'another user cannot delete it');

insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
select auth.uid(), lpad(to_hex(i), 64, 'd'), repeat('A', 22) || '==', repeat('A', 16), repeat('A', 40), 600000
from generate_series(1, 99) as numbers(i);
select throws_ok($$insert into public.encrypted_keys (user_id, fingerprint, salt, iv, ciphertext, iterations)
  values (auth.uid(), repeat('e', 64), repeat('A', 22) || '==', repeat('A', 16), repeat('A', 40), 600000)$$,
  '23514', null, 'an account holds at most 100 saved keys');
select lives_ok($$update public.encrypted_keys set ciphertext = repeat('C', 40) where fingerprint = repeat('a', 64)$$,
  'a full account can still replace a copy');
select lives_ok($$delete from public.encrypted_keys where fingerprint = repeat('a', 64)$$,
  'the owner deletes a copy');

select lives_ok($$select public.delete_my_data()$$, 'cloud data can be deleted');
select is((select count(*) from public.encrypted_keys), 0::bigint, 'saved keys are removed with it');

set local role anon;
select throws_ok($$select * from public.encrypted_keys$$, '42501', null, 'a visitor cannot read saved keys');

select * from finish();
rollback;
