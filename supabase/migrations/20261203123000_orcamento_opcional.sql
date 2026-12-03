create or replace function public.submit_request(r uuid, data jsonb, files jsonb, expected int default 0)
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
  insert into public.request_history(request_id,actor,status,description)
    select r,auth.uid(),status,label from public.purchase_requests where id=r;
  insert into public.notifications(recipient,request_id,message)
    select id,r,label || case when data->>'priority'='Emergencial' then ' · Emergencial' else '' end from public.profiles where role='administrativo';
  return r;
end $$;
