-- STEP 3 of 3 — You. Run AFTER creating your login in Supabase → Authentication → Users → Add user
-- (your own address, any password, "auto confirm" on). Replace you@example.com below with that address
-- before running; no real address is kept in the repo.

insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'you@example.com'
on conflict (user_id, role) do nothing;

insert into public.subscribers (email, first_name, company, role, firm_type, source, referral_code, unsubscribe_token, sectors)
values ('you@example.com', 'Editor', null, 'gp', 'firm', 'editor',
        lower(substr(md5(random()::text), 1, 8)), encode(gen_random_bytes(16), 'hex'),
        array['Industrials','Business Services','Aerospace & Defense'])
on conflict (email) do update set status = 'active', unsubscribed_at = null, role = 'gp';

-- Verify:
select u.email, r.role from auth.users u join public.user_roles r on r.user_id = u.id;
select email, status, referral_code, sectors from public.subscribers where email = 'you@example.com';
