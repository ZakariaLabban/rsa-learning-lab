begin;

select plan(9);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
values
  ('55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'harden-a@example.test', '', now()),
  ('66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'harden-b@example.test', '', now())
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);

-- exactly the columns the browser sends when it creates a link
select lives_ok($$insert into public.shared_keys (id, user_id, slug, name, n, e, fingerprint)
  values (gen_random_uuid(), auth.uid(), repeat('a', 48), 'Key', '187', '7', repeat('a', 64))$$,
  'a share link is created from the columns the app sends');
select lives_ok($$insert into public.shared_keys (user_id, slug, name, n, e, fingerprint)
  values (auth.uid(), repeat('b', 48), 'Key', '187', '7', repeat('b', 64))$$,
  'a share link without an id gets one from the database');
select throws_ok($$update public.shared_keys set n = '221' where slug = repeat('a', 48)$$,
  '23514', null, 'the key behind a link cannot be changed');
select lives_ok($$update public.shared_keys set revoked_at = now() where slug = repeat('a', 48)$$,
  'a link can be revoked');
select throws_ok($$update public.shared_keys set revoked_at = null where slug = repeat('a', 48)$$,
  '23514', null, 'a revoked link stays revoked');

insert into public.contacts (id, user_id, name, n, e, fingerprint)
values ('99999999-9999-4999-8999-999999999999', auth.uid(), 'Bob', '187', '7', repeat('c', 64));
select throws_ok($$update public.contacts set n = '221' where name = 'Bob'$$,
  '23514', null, 'a contact cannot change its numbers');
select lives_ok($$update public.contacts set verified = true, name = 'Robert' where name = 'Bob'$$,
  'a contact can still be renamed and checked');

insert into public.public_keys (id, user_id, name, n, e, fingerprint, deleted_at)
select gen_random_uuid(), auth.uid(), 'Old ' || i, '187', '7', lpad(to_hex(i), 64, 'a'), now()
from generate_series(1, 1000) as numbers(i);
select throws_ok($$insert into public.public_keys (id, user_id, name, n, e, fingerprint, deleted_at)
  values (gen_random_uuid(), auth.uid(), 'One more', '187', '7', repeat('d', 64), now())$$,
  '23514', null, 'deleted rows count toward the stored row limit');

select set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
select lives_ok($$insert into public.contacts (id, user_id, name, n, e, fingerprint)
  values ('99999999-9999-4999-8999-999999999999', auth.uid(), 'Bob', '187', '7', repeat('c', 64))$$,
  'a second account can store the same contact id');

select * from finish();
rollback;
