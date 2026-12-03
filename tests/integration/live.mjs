// Run against the disposable local Supabase stack in CI.
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
const url = process.env.API_URL;
assert.equal(new URL(url).hostname, "127.0.0.1");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(url, process.env.SERVICE_ROLE_KEY, options);
async function ok(result) {
  const {data,error} = await result;
  assert.ifError(error); return data;
}
async function account(role) {
  const email = crypto.randomUUID() + "@local.example";
  const password = crypto.randomUUID();
  const {user} = await ok(service.auth.admin.createUser({ email, password, email_confirm:true }));
  await ok(service.from("profiles").insert({id:user.id, name:role, role}));
  const client = createClient(url, process.env.ANON_KEY, options);
  await ok(client.auth.signInWithPassword({email,password}));
  return client;
}
const [supervisor, admin] = await Promise.all([account("supervisor"),account("administrativo")]);
const request = crypto.randomUUID();
async function listen(client) {
  const events = [];
  const channel = client.channel("test-" + crypto.randomUUID()).on("postgres_changes",
    {event:"*",schema:"public",table:"purchase_requests",filter:"id=eq." + request},
    event => events.push(event.new.status));
  const {data:{session}} = await client.auth.getSession();
  await client.realtime.setAuth(session.access_token);
  await new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(Error("Postgres subscription timed out")),45000);
    channel.on("system",{},event=>{
      if (event.extension !== "postgres_changes") return;
      console.log("Postgres subscription:",event.status,event.message);
      clearTimeout(timer);
      if(event.status==="ok") resolve(); else reject(Error(event.message));
    }).subscribe((state,error)=>{
      if(state==="CHANNEL_ERROR" || state==="TIMED_OUT") {
        clearTimeout(timer); reject(error ?? Error(state));
      }
    });
  });
  return async status => {
    const deadline = Date.now()+10000;
    while (!events.includes(status) && Date.now()<deadline) await new Promise(r=>setTimeout(r,100));
    assert.ok(events.includes(status), "Evento recebido: "+status);
    const row = await ok(client.from("purchase_requests").select("status").eq("id",request).single());
    assert.equal(row.status,status);
  };
}
try {
  const [atAdmin,atSupervisor] = await Promise.all([listen(admin),listen(supervisor)]);
  await ok(supervisor.rpc("submit_request",{r:request,data:{supplier:"Teste",description:"Peça",amount:2,cost_center:"Teste",priority:"Emergencial",emergency_reason:"Teste",reason:"Teste"},files:[]}));
  await atAdmin("recebida");
  await ok(admin.rpc("advance_request",{r:request,expected:1,action:"analisar",data:{}}));
  await atSupervisor("analise");
  console.log("Criação e início da análise sincronizados entre duas sessões autenticadas.");
} finally {
  await Promise.all([admin.removeAllChannels(), supervisor.removeAllChannels()]);
}
