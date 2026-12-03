alter table public.notifications add column read_at timestamptz;
create function public.read_notice(notice_id bigint) returns void language sql security definer set search_path='' as $$
 update public.notifications set read_at=now() where id=notice_id and recipient=auth.uid() and read_at is null
$$;
revoke all on function public.read_notice(bigint) from public,anon;
grant execute on function public.read_notice(bigint) to authenticated;

create function compras_private.notify_status() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status in ('analise','aprovada') and old.status<>new.status then
   insert into public.notifications(recipient,request_id,message) values(new.supervisor,new.id,
    case new.status when 'analise' then 'Análise iniciada' else 'Aprovada no SAP · aguarde a liberação da compra' end);
 end if;
 return new;
end $$;
create trigger notify_status after update of status on public.purchase_requests for each row execute function compras_private.notify_status();

create table public.push_devices (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid() references public.profiles,
 endpoint text not null unique, keys jsonb not null,
 check(endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^[:space:]#]+$' and length(endpoint)<4096),
 check(jsonb_typeof(keys)='object' and keys ?& array['auth','p256dh'] and (keys->>'auth') ~ '^[A-Za-z0-9_-]{22}$' and (keys->>'p256dh') ~ '^[A-Za-z0-9_-]{87}$')
);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from public,anon,authenticated;
grant select,insert,delete on public.push_devices to authenticated;
grant update(keys) on public.push_devices to authenticated;
create policy device_owner on public.push_devices to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
create table compras_private.push_jobs (
 notice bigint references public.notifications on delete cascade, device uuid references public.push_devices on delete cascade,
 due timestamptz not null default now(), tries int not null default 0, lease uuid, primary key(notice,device)
);
create function compras_private.queue_push() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into compras_private.push_jobs(notice,device) select new.id,id from public.push_devices where owner_id=new.recipient;
 return new;
end $$;
create trigger queue_push after insert on public.notifications for each row execute function compras_private.queue_push();

create function public.claim_push() returns table(notice bigint,device uuid,lease uuid,endpoint text,keys jsonb,request_id uuid,message text)
language sql security definer set search_path='' as $$
 with batch as (select j.notice,j.device from compras_private.push_jobs j where j.due<=now() and j.tries<10 order by j.due limit 40 for update skip locked),
 claimed as (update compras_private.push_jobs j set lease=gen_random_uuid(),tries=tries+1,due=now()+make_interval(secs=>least(3600,120*(j.tries+1))) from batch b where (j.notice,j.device)=(b.notice,b.device) returning j.*)
 select c.notice,c.device,c.lease,d.endpoint,d.keys,n.request_id,n.message from claimed c join public.notifications n on n.id=c.notice join public.push_devices d on d.id=c.device and d.owner_id=n.recipient
$$;
create function public.finish_push(job_lease uuid,expired boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if expired then delete from public.push_devices where id=(select device from compras_private.push_jobs where lease=job_lease);
 else delete from compras_private.push_jobs where lease=job_lease; end if;
end $$;
revoke all on function public.claim_push(),public.finish_push(uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_push(),public.finish_push(uuid,boolean) to service_role;

do $$ declare t text; begin
 if exists(select from pg_publication where pubname='supabase_realtime') then
 foreach t in array array['purchase_requests','request_history','request_attachments','pending_orders','notifications','fiscal_documents'] loop
 if not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
 execute format('alter publication supabase_realtime add table public.%I',t); end if;
 end loop; end if;
end $$;
