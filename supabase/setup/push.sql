-- Hosted setup. Provision Vault entries transjap_vapid_private, transjap_vapid_public,
-- transjap_push_token and transjap_dispatch_url before enabling the schedule.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create or replace function public.push_credentials(candidate text) returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('publicKey',(select decrypted_secret from vault.decrypted_secrets where name='transjap_vapid_public'),
 'privateKey',(select decrypted_secret from vault.decrypted_secrets where name='transjap_vapid_private'))
 where candidate=(select decrypted_secret from vault.decrypted_secrets where name='transjap_push_token')
$$;
revoke all on function public.push_credentials(text) from public,anon,authenticated;
grant execute on function public.push_credentials(text) to service_role;
create or replace function public.push_public_key() returns text language sql security definer set search_path='' as $$
 select decrypted_secret from vault.decrypted_secrets where name='transjap_vapid_public' and exists(select from public.profiles where id=auth.uid())
$$;
revoke all on function public.push_public_key() from public,anon;
grant execute on function public.push_public_key() to authenticated;
select cron.schedule('transjap-push','15 seconds',$job$
select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='transjap_dispatch_url'),
headers:=jsonb_build_object('Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='transjap_push_token')),body:='{}',timeout_milliseconds:=30000)
where exists(select from compras_private.push_jobs where due<=now() and tries<10)
$job$);
