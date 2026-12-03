-- A SC dispara push sem criar uma entrada na central de notificações.
alter table compras_private.push_jobs
  add column id bigint generated always as identity,
  add column sc_request uuid references public.purchase_requests on delete cascade,
  add column sc_number text,
  drop constraint push_jobs_pkey,
  alter column notice drop not null,
  add primary key (id),
  add unique (notice, device),
  add unique (sc_request, device),
  add check (
    (notice is not null and sc_request is null and sc_number is null) or
    (notice is null and sc_request is not null and sc_number is not null)
  );

create function compras_private.allows_notice_push(recipient uuid, request_id uuid, notice_message text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.profiles p
    where p.id = recipient and (
      p.role = 'administrativo' or exists (
        select from public.purchase_requests r
        where r.id = request_id and r.supervisor = p.id
          and notice_message = 'Compra liberada · PC ' || r.pc
      )
    )
  )
$$;

-- Descarta somente trabalhos de transporte pendentes que perderam a elegibilidade.
delete from compras_private.push_jobs j
using public.notifications n
where n.id = j.notice
  and not compras_private.allows_notice_push(n.recipient, n.request_id, n.message);

create or replace function compras_private.queue_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if compras_private.allows_notice_push(new.recipient, new.request_id, new.message) then
    insert into compras_private.push_jobs(notice, device)
      select new.id, d.id from public.push_devices d where d.owner_id = new.recipient
      on conflict (notice, device) do nothing;
  end if;
  return new;
end
$$;

create function compras_private.queue_sc_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into compras_private.push_jobs(sc_request, sc_number, device)
    select new.id, new.sc, d.id from public.push_devices d where d.owner_id = new.supervisor
    on conflict (sc_request, device) do nothing;
  return new;
end
$$;

create trigger queue_sc_push after update of status on public.purchase_requests
for each row when (old.status = 'analise' and new.status = 'sap' and new.sc is not null)
execute function compras_private.queue_sc_push();

-- O despachante continua usando a mesma resposta. IDs negativos identificam
-- avisos de SC que abrem a requisição sem marcar uma entrada da central como lida.
create or replace function public.claim_push()
returns table(notice bigint, device uuid, lease uuid, endpoint text, keys jsonb, request_id uuid, message text)
language sql security definer set search_path = '' as $$
  with batch as (
    select j.id from compras_private.push_jobs j
    where j.due <= now() and j.tries < 10
    order by j.due, j.id limit 40 for update skip locked
  ), claimed as (
    update compras_private.push_jobs j
    set lease = gen_random_uuid(), tries = j.tries + 1,
        due = now() + make_interval(secs => least(3600, 120 * (j.tries + 1)))
    from batch b where j.id = b.id returning j.*
  )
  select coalesce(n.id, -c.id), c.device, c.lease, d.endpoint, d.keys,
         coalesce(n.request_id, c.sc_request),
         coalesce(n.message, 'SC ' || c.sc_number || ' registrada no SAP · aguardando aprovação')
  from claimed c
  left join public.notifications n on n.id = c.notice
  left join public.purchase_requests r on r.id = c.sc_request
  join public.push_devices d on d.id = c.device and d.owner_id = coalesce(n.recipient, r.supervisor)
$$;
