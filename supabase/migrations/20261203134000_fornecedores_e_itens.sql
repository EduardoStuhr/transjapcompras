create table public.suppliers (
  name text primary key check (name=upper(btrim(name)) and name<>'')
);
alter table public.suppliers enable row level security;
revoke all on public.suppliers from public,anon,authenticated;
grant select on public.suppliers to authenticated;
create policy suppliers_read on public.suppliers for select to authenticated
  using (exists (select from public.profiles where id=(select auth.uid())));

alter table public.request_items add column items jsonb;

create or replace function public.submit_request(r uuid, data jsonb, files jsonb, expected int default 0)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_row public.purchase_requests; owner_id uuid:=auth.uid(); retro boolean:=coalesce((data->>'retro')::boolean,false);
  label text; current_status text; line jsonb; lines jsonb:=data->'items';
  total numeric := 0; unit_price numeric; item_quantity numeric; item_description text;
  summary text;
begin
  if not exists(select from public.profiles where id=auth.uid()) then raise exception 'Acesso negado'; end if;
  perform pg_advisory_xact_lock(hashtextextended(r::text,0));
  select * into current_row from public.purchase_requests where id=r for update;
  if found and expected=0 then
    if current_row.created_by<>auth.uid() then raise exception 'Acesso negado'; end if;
    return r;
  end if;
  if lines is null then
    total := (data->>'amount')::numeric;
    summary := data->>'description';
  else
    if jsonb_typeof(lines) <> 'array' then raise exception 'Lista de itens inválida'; end if;
    if jsonb_array_length(lines) not between 1 and 200 then
      raise exception 'Informe de 1 a 200 itens';
    end if;
    for line in select value from jsonb_array_elements(lines) loop
      item_description := nullif(btrim(line->>'description'),'');
      item_quantity := (line->>'quantity')::numeric;
      unit_price := (line->>'unit_price')::numeric;
      if item_description is null or item_quantity is null or unit_price is null
         or item_quantity not between 0.001 and 999999999.999
         or unit_price not between 0 and 999999999.99
         or item_quantity <> round(item_quantity,3) or unit_price <> round(unit_price,2)
      then raise exception 'Confira a descrição, a quantidade e o valor unitário de cada item'; end if;
      total := total + round(item_quantity * unit_price,2);
      summary := concat_ws('; ',summary,item_description);
    end loop;
    if total <= 0 or total >= 1000000000000 then
      raise exception 'Valor total da requisição inválido';
    end if;
  end if;
  if current_row.id is not null then
    if current_row.created_by<>auth.uid() then raise exception 'Acesso negado'; end if;
    if current_row.version<>expected or current_row.status<>'correcao' or current_row.supervisor<>auth.uid()
       then raise exception 'Atualize a requisição antes de corrigir'; end if;
    update public.purchase_requests set status='recebida',supplier=upper(btrim(data->>'supplier')),amount=total,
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
    values(r,owner_id,auth.uid(),case when retro then 'retroativa' else 'regular' end,current_status,upper(btrim(data->>'supplier')),
      total,data->>'cost_center',data->>'priority',data->>'reason',data->>'emergency_reason',
      nullif(data->>'needed_on','')::date,data->>'terms',data->>'contact',data->>'notes',nullif(data->>'purchase_date','')::date,data->>'exception_reason');
    label:=case when retro then 'Compra registrada sem autorização prévia' else 'Requisição recebida' end;
  end if;
  insert into public.request_items(request_id,description,quantity,items)
    values(r,summary,case when lines is null then nullif(data->>'quantity','')::numeric end,lines)
    on conflict(request_id) do update set description=excluded.description,
      quantity=excluded.quantity,items=excluded.items;
  perform compras_private.attach(r,files,'orcamento');
  insert into public.request_history(request_id,actor,status,description)
    select r,auth.uid(),status,label from public.purchase_requests where id=r;
  insert into public.notifications(recipient,request_id,message)
    select id,r,label || case when data->>'priority'='Emergencial' then ' · Emergencial' else '' end from public.profiles where role='administrativo';
  return r;
end $$;
