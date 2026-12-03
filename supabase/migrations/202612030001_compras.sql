create table public.profiles (
  id uuid primary key references auth.users on delete restrict,
  name text not null check (btrim(name) <> ''),
  role text not null check (role in ('supervisor','administrativo'))
);
create table public.purchase_requests (
  id uuid primary key,
  number bigint generated always as identity unique,
  supervisor uuid not null references public.profiles,
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1,
  origin text not null check (origin in ('regular','retroativa')),
  status text not null check (status in ('recebida','analise','correcao','sap','aprovada','recusada','liberada','nota','finalizada','cancelada','sem_autorizacao')),
  supplier text not null check (btrim(supplier) <> ''),
  amount numeric(14,2) not null check (amount > 0),
  cost_center text not null check (btrim(cost_center) <> ''),
  priority text not null check (priority in ('Normal','Urgente','Emergencial')),
  reason text not null check (btrim(reason) <> ''),
  emergency_reason text,
  needed_on date, terms text, contact text, notes text,
  purchase_date date, exception_reason text,
  sc text, pc text,
  check (priority <> 'Emergencial' or nullif(btrim(emergency_reason),'') is not null),
  check ((origin='retroativa') = (status='sem_autorizacao')),
  check (origin='regular' or (purchase_date is not null and nullif(btrim(exception_reason),'') is not null)),
  check (status not in ('liberada','nota','finalizada') or nullif(btrim(pc),'') is not null)
);
create index purchase_supervisor_date on public.purchase_requests(supervisor,created_at desc);
create table public.request_items (
  request_id uuid primary key references public.purchase_requests,
  description text not null check (btrim(description)<>''),
  quantity numeric check (quantity > 0)
);
create table public.request_attachments (
  path text primary key, request_id uuid not null references public.purchase_requests,
  name text not null, kind text not null check (kind in ('orcamento','nf','boleto')),
  created_at timestamptz not null default now()
);
create table public.pending_orders (
  request_id uuid primary key references public.purchase_requests, pc text not null check (btrim(pc)<>'')
);
alter table public.pending_orders enable row level security;
revoke all on public.pending_orders from public,anon,authenticated;
grant select on public.pending_orders to authenticated;
create table public.request_history (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.purchase_requests, actor uuid not null references public.profiles,
  status text not null, description text not null, created_at timestamptz not null default now()
);
create index request_history_order on public.request_history(request_id,id);
create table public.notifications (
  id bigint generated always as identity primary key, recipient uuid not null references public.profiles,
  request_id uuid not null references public.purchase_requests, message text not null,
  created_at timestamptz not null default now()
);
create index notification_recipient on public.notifications(recipient,id desc);
create table public.fiscal_documents (
  request_id uuid primary key references public.purchase_requests,
  invoice text not null check (btrim(invoice)<>''), issued date not null, amount numeric(14,2) not null check (amount>0),
  due date, boleto_received boolean not null, sent_finance boolean not null, updated_at timestamptz not null default now()
);
create function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.profiles where id=auth.uid() and role='administrativo')
$$;
create function public.can_read_request(r uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.purchase_requests where id=r and (public.is_admin() or supervisor=auth.uid()))
$$;
alter table public.profiles enable row level security;
alter table public.purchase_requests enable row level security;
alter table public.request_items enable row level security;
alter table public.request_attachments enable row level security;
alter table public.request_history enable row level security;
alter table public.notifications enable row level security;
alter table public.fiscal_documents enable row level security;
create policy profile_read on public.profiles for select to authenticated using (id=auth.uid() or public.is_admin());
create policy requests_read on public.purchase_requests for select to authenticated using (supervisor=auth.uid() or public.is_admin());
create policy pending_read on public.pending_orders for select to authenticated using (public.is_admin());
create policy item_read on public.request_items for select to authenticated using (public.can_read_request(request_id));
create policy attachment_read on public.request_attachments for select to authenticated using (public.is_admin() or (kind='orcamento' and public.can_read_request(request_id)));
create policy history_read on public.request_history for select to authenticated using (public.can_read_request(request_id));
create policy notifications_read on public.notifications for select to authenticated using (recipient=auth.uid());
create policy fiscal_read on public.fiscal_documents for select to authenticated using (public.is_admin());
revoke all on public.profiles,public.purchase_requests,public.request_items,public.request_attachments,public.request_history,public.notifications,public.fiscal_documents from public,anon,authenticated;
grant select on public.profiles,public.purchase_requests,public.request_items,public.request_attachments,public.request_history,public.notifications,public.fiscal_documents to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('compras','compras',false,10485760,array['application/pdf','image/jpeg','image/png','image/webp']);
create policy upload_document on storage.objects for insert to authenticated with check (
  bucket_id='compras' and split_part(name,'/',1)=auth.uid()::text
  and exists(select from public.profiles where id=auth.uid())
  and name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}\.(pdf|jpg|png|webp)$'
);
create policy download_document on storage.objects for select to authenticated using (
  bucket_id='compras' and exists(select from public.request_attachments a where a.path=storage.objects.name and
    (public.is_admin() or (a.kind='orcamento' and public.can_read_request(a.request_id))))
);

create schema if not exists compras_private;
revoke all on schema compras_private from public,anon,authenticated;
create function compras_private.attach(r uuid, files jsonb, category text) returns void language plpgsql set search_path='' as $$
declare f jsonb;
begin
  if jsonb_typeof(files) is distinct from 'array' or jsonb_array_length(files)>8 then raise exception 'Lista de anexos inválida'; end if;
  for f in select value from jsonb_array_elements(files) loop
    if not exists(select from storage.objects where bucket_id='compras' and name=f->>'path'
       and split_part(name,'/',1)=auth.uid()::text and split_part(name,'/',2)=r::text)
       or nullif(btrim(f->>'name'),'') is null then raise exception 'Anexo inválido ou incompleto'; end if;
    insert into public.request_attachments(path,request_id,name,kind) values(f->>'path',r,left(f->>'name',200),category);
  end loop;
end $$;

create function public.submit_request(r uuid, data jsonb, files jsonb, expected int default 0)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_row public.purchase_requests; owner_id uuid:=auth.uid(); retro boolean:=coalesce((data->>'retro')::boolean,false);
  label text; current_status text;
begin
  if not exists(select from public.profiles where id=auth.uid()) then raise exception 'Acesso negado'; end if;
  perform pg_advisory_xact_lock(hashtextextended(r::text,0));
  select * into current_row from public.purchase_requests where id=r for update;
  if found then
    if current_row.created_by<>auth.uid() then raise exception 'Acesso negado'; end if;
    if expected=0 then return r; end if;
    if current_row.version<>expected or current_row.status<>'correcao' or current_row.supervisor<>auth.uid()
       then raise exception 'Atualize a requisição antes de corrigir'; end if;
    update public.purchase_requests set status='recebida',supplier=data->>'supplier',amount=(data->>'amount')::numeric,
      cost_center=data->>'cost_center',priority=data->>'priority',reason=data->>'reason',emergency_reason=data->>'emergency_reason',
      needed_on=nullif(data->>'needed_on','')::date,terms=data->>'terms',contact=data->>'contact',notes=data->>'notes',
      version=version+1,updated_at=now() where id=r;
    label:='Requisição corrigida';
  else
    if expected<>0 then raise exception 'Requisição inexistente'; end if;
    if retro then
      if not public.is_admin() then raise exception 'Acesso negado'; end if;
      owner_id:=(data->>'supervisor')::uuid;
      if not exists(select from public.profiles where id=owner_id and role='supervisor') then raise exception 'Supervisor inválido'; end if;
    elsif public.is_admin() then raise exception 'Criação reservada ao supervisor'; end if;
    current_status:=case when retro then 'sem_autorizacao' else 'recebida' end;
    insert into public.purchase_requests(id,supervisor,created_by,origin,status,supplier,amount,cost_center,priority,reason,
      emergency_reason,needed_on,terms,contact,notes,purchase_date,exception_reason)
    values(r,owner_id,auth.uid(),case when retro then 'retroativa' else 'regular' end,current_status,data->>'supplier',
      (data->>'amount')::numeric,data->>'cost_center',data->>'priority',data->>'reason',data->>'emergency_reason',
      nullif(data->>'needed_on','')::date,data->>'terms',data->>'contact',data->>'notes',nullif(data->>'purchase_date','')::date,data->>'exception_reason');
    label:=case when retro then 'Compra registrada sem autorização prévia' else 'Requisição recebida' end;
  end if;
  insert into public.request_items values(r,data->>'description',nullif(data->>'quantity','')::numeric)
    on conflict(request_id) do update set description=excluded.description,quantity=excluded.quantity;
  perform compras_private.attach(r,files,'orcamento');
  if not exists(select from public.request_attachments where request_id=r and kind='orcamento') then raise exception 'Anexe o orçamento'; end if;
  insert into public.request_history(request_id,actor,status,description)
    select r,auth.uid(),status,label from public.purchase_requests where id=r;
  insert into public.notifications(recipient,request_id,message)
    select id,r,label || case when data->>'priority'='Emergencial' then ' · Emergencial' else '' end from public.profiles where role='administrativo';
  return r;
end $$;

create function public.advance_request(r uuid, expected int, action text, data jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare rec public.purchase_requests; next_status text; label text; value text:=nullif(btrim(data->>'value'),'');
begin
  if not public.is_admin() then raise exception 'Acesso administrativo necessário'; end if;
  select * into rec from public.purchase_requests where id=r for update;
  if not found or rec.version<>expected then raise exception 'Recarregue os dados da requisição'; end if;
  case
    when action='analisar' and rec.status='recebida' then next_status:='analise'; label:='Análise iniciada';
    when action='corrigir' and rec.status='analise' and value is not null then next_status:='correcao'; label:='Correção solicitada · '||value;
    when action='sc' and rec.status='analise' and value is not null then next_status:='sap'; label:='SC registrada · '||value;
    when action='aprovar' and rec.status='sap' then next_status:='aprovada'; label:='Aprovação no SAP registrada';
    when action='recusar' and rec.status='sap' and value is not null then next_status:='recusada'; label:='Recusa no SAP · '||value;
    when action='pc' and rec.status='aprovada' and value is not null then
      insert into public.pending_orders values(r,value) on conflict(request_id) do update set pc=excluded.pc;
      next_status:='aprovada'; label:='PC registrado pelo administrativo';
    when action='liberar' and rec.status='aprovada' and exists(select from public.pending_orders where request_id=r) then
      select pc into value from public.pending_orders where request_id=r;
      next_status:='liberada'; label:='Compra liberada · PC '||value;
    when action='aguardar' and rec.status='liberada' then next_status:='nota'; label:='Aguardando nota fiscal';
    when action='documentar' and rec.status in ('liberada','nota') then
      insert into public.fiscal_documents(request_id,invoice,issued,amount,due,boleto_received,sent_finance)
        values(r,data->>'invoice',(data->>'issued')::date,(data->>'amount')::numeric,nullif(data->>'due','')::date,
          (data->>'boleto_received')::boolean,(data->>'sent_finance')::boolean)
        on conflict(request_id) do update set invoice=excluded.invoice,issued=excluded.issued,amount=excluded.amount,
          due=excluded.due,boleto_received=excluded.boleto_received,sent_finance=excluded.sent_finance,updated_at=now();
      perform compras_private.attach(r,coalesce(data->'nf','[]'),'nf');
      perform compras_private.attach(r,coalesce(data->'boleto','[]'),'boleto');
      next_status:='nota'; label:='Documentação fiscal registrada · NF '||(data->>'invoice')||' · Valor '||(data->>'amount');
    when action='finalizar' and rec.status='nota' and exists(select from public.fiscal_documents where request_id=r)
      then next_status:='finalizada'; label:='Requisição finalizada';
    when action='cancelar' and rec.status in ('recebida','analise','correcao','sap','aprovada') and value is not null
      then next_status:='cancelada'; label:='Cancelada · '||value;
    else raise exception 'Ação indisponível nesta etapa ou informação obrigatória ausente';
  end case;
  update public.purchase_requests set status=next_status,updated_at=now(),version=version+1,
    sc=case when action='sc' then value else sc end, pc=case when action='liberar' then value else pc end where id=r;
  insert into public.request_history(request_id,actor,status,description) values(r,auth.uid(),next_status,label);
  if action in ('corrigir','recusar','liberar','cancelar') then
    insert into public.notifications(recipient,request_id,message) values(rec.supervisor,r,label);
  end if;
end $$;
revoke all on function public.submit_request(uuid,jsonb,jsonb,int),public.advance_request(uuid,int,text,jsonb),public.is_admin(),public.can_read_request(uuid) from public,anon;
grant execute on function public.submit_request(uuid,jsonb,jsonb,int),public.advance_request(uuid,int,text,jsonb),public.is_admin(),public.can_read_request(uuid) to authenticated;
alter table public.request_history add column actor_name text not null;
create function compras_private.history_actor() returns trigger language plpgsql set search_path='' as $$
begin
  select name into new.actor_name from public.profiles where id=new.actor;
  return new;
end $$;
create trigger capture_actor before insert on public.request_history for each row execute function compras_private.history_actor();
