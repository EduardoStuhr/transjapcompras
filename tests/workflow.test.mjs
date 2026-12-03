import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { csv } from "../src/csv.ts";
let pg;
const A = "00000000-0000-4000-a000-000000000001",
  B = "00000000-0000-4000-a000-000000000002",
  ADMIN = "00000000-0000-4000-a000-000000000003";
const base = {
  supplier: "Fornecedor de teste",
  description: "Serviço",
  amount: "100",
  priority: "Normal",
  cost_center: "Oficina",
  reason: "Manutenção",
};
const run = (sql, args = []) => pg.query(sql, args);
async function as(uid) {
  await pg.exec("reset role");
  await run("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  await pg.exec("set role authenticated");
}
async function proof(r, uid = A, ext = "pdf", name = "cotacao.pdf") {
  const path = uid + "/" + r + "/" + crypto.randomUUID() + "." + ext;
  await run(
    "insert into storage.objects(bucket_id,name) values ('compras',$1)",
    [path],
  );
  return { path, name };
}
async function submit(r, files, data = base, expected = 0) {
  return run("select public.submit_request($1,$2,$3,$4)", [
    r,
    JSON.stringify(data),
    JSON.stringify(files),
    expected,
  ]);
}
async function value(r) {
  return (await run("select * from purchase_requests where id=$1", [r]))
    .rows[0];
}
async function act(r, action, data = {}, ver) {
  return run("select public.advance_request($1,$2,$3,$4)", [
    r,
    ver ?? (await value(r)).version,
    action,
    JSON.stringify(data),
  ]);
}
async function start() {
  await as(A);
  const r = crypto.randomUUID();
  await submit(r, [await proof(r)]);
  return r;
}
before(async () => {
  pg = await PGlite.create();
  await pg.exec(`
  create schema auth; create schema storage; create role anon; create role authenticated; create role service_role;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  grant usage on schema auth,storage to authenticated; grant select,insert on storage.objects to authenticated;
 `);
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(migrations)).sort()) {
    if (file.endsWith(".sql")) {
      await pg.exec(await readFile(new URL(file, migrations), "utf8"));
    }
  }
  for (const [id, name, role] of [
    [A, "Supervisor A", "supervisor"],
    [B, "Supervisor B", "supervisor"],
    [ADMIN, "Administrativo", "administrativo"],
  ]) {
    await run("insert into auth.users values($1)", [id]);
    await run("insert into profiles values($1,$2,$3)", [id, name, role]);
  }
});
after(async () => await pg?.close());
test("aceita requisição sem orçamento, valida emergência e desfaz gravação incompleta", async () => {
  await as(A);
  const withoutProof = crypto.randomUUID();
  await submit(withoutProof, []);
  assert.equal((await value(withoutProof)).status, "recebida");
  const r = crypto.randomUUID();
  const f = await proof(r);
  await assert.rejects(submit(r, [f], { ...base, priority: "Emergencial" }));
  assert.equal(await value(r), undefined);
  await submit(r, [f], {
    ...base,
    priority: "Emergencial",
    emergency_reason: "Equipamento parado",
  });
  await as(ADMIN);
  assert.match(
    (await run("select message from notifications where request_id=$1", [r]))
      .rows[0].message,
    /Emergencial/,
  );
});
test("reenvio gera uma requisição e um evento", async () => {
  const r = await start();
  await submit(r, []);
  assert.equal(
    (await run("select * from request_history where request_id=$1", [r])).rows
      .length,
    1,
  );
});
test("grava várias peças e calcula o total pelos valores unitários", async () => {
  await as(A);
  const r = crypto.randomUUID();
  const items = [
    { description: "Parafuso", quantity: "3", unit_price: "1.25" },
    { description: "Óleo", quantity: "2.500", unit_price: "1.01" },
  ];
  await submit(r, [], { ...base, supplier: "  fornecedor novo  ", items });
  assert.equal((await value(r)).supplier, "FORNECEDOR NOVO");
  assert.equal(Number((await value(r)).amount), 6.28);
  assert.deepEqual((await run("select items from request_items where request_id=$1", [r])).rows[0].items, items);
  await assert.rejects(submit(crypto.randomUUID(), [], { ...base, items: [] }), /Informe de 1 a 200/);
});
test("RLS isola supervisores, documentos, histórico e notificações", async () => {
  const r = await start();
  assert.equal(
    (
      await run("select * from storage.objects where name like $1", [
        "%/" + r + "/%",
      ])
    ).rows.length,
    1,
  );
  await as(B);
  assert.equal(await value(r), undefined);
  for (const table of [
    "request_attachments",
    "request_items",
    "request_history",
    "notifications",
  ]) {
    assert.equal(
      (await run("select * from " + table + " where request_id=$1", [r])).rows
        .length,
      0,
    );
  }
  assert.equal(
    (
      await run("select * from storage.objects where name like $1", [
        "%/" + r + "/%",
      ])
    ).rows.length,
    0,
  );
  await assert.rejects(submit(r, []), /Acesso/);
  await assert.rejects(
    run("update profiles set role='administrativo' where id=$1", [B]),
    /permission denied/,
  );
  await as(A);
  await assert.rejects(act(r, "analisar"), /administrativo/);
  await assert.rejects(
    run("update purchase_requests set status='liberada' where id=$1", [r]),
    /permission denied/,
  );
});
test("correção, controle de versão, recusa e comunicação", async () => {
  const r = await start();
  await as(ADMIN);
  await act(r, "analisar");
  await act(r, "corrigir", { value: "Rever quantidade" });
  await as(A);
  const version = (await value(r)).version;
  await submit(r, [], { ...base, quantity: 2 }, version);
  await assert.rejects(submit(r, [], base, version), /Atualize/);
  await as(ADMIN);
  await act(r, "analisar");
  await act(r, "sc", { value: "0012" });
  await assert.rejects(act(r, "recusar"));
  await act(r, "recusar", { value: "Verba indisponível" });
  await as(A);
  assert.equal((await value(r)).status, "recusada");
  assert.equal(
    (await run("select * from notifications where request_id=$1", [r])).rows
      .length,
    4,
  );
});
test("aprovação no SAP exige PC e liberação explícita, divergência fiscal preserva valor autorizado", async () => {
  const r = await start();
  await as(ADMIN);
  await assert.rejects(act(r, "liberar"));
  await act(r, "analisar");
  await act(r, "sc", { value: "0008" });
  await act(r, "aprovar");
  await assert.rejects(act(r, "liberar"));
  await act(r, "pc", { value: "002589" });
  assert.equal((await value(r)).status, "aprovada");
  await as(A);
  assert.equal((await value(r)).pc, null);
  assert.equal((await run("select * from pending_orders where request_id=$1",[r])).rows.length,0);
  const endpoint = "https://fcm.googleapis.com/supervisor-a-teste";
  const keys = JSON.stringify({ auth: "a".repeat(22), p256dh: "b".repeat(87) });
  await run("insert into public.push_devices(endpoint,keys) values($1,$2)", [endpoint, keys]);
  await as(ADMIN);
  await act(r, "liberar");
  await pg.exec("set role service_role");
  const queued = (await run("select endpoint, message from public.claim_push() where request_id=$1", [r])).rows;
  assert.deepEqual(queued, [{ endpoint, message: "Compra liberada · PC 002589" }]);
  await as(A);
  assert.equal((await value(r)).pc, "002589");
  await as(ADMIN);
  await act(r, "aguardar");
  await assert.rejects(act(r, "finalizar"));
  const f = await proof(r, ADMIN, "pdf", "NF.pdf");
  await act(r, "documentar", {
    invoice: "14",
    issued: "2026-12-03",
    amount: "99",
    boleto_received: true,
    sent_finance: true,
    nf: [f],
  });
  await act(r, "finalizar");
  assert.equal(Number((await value(r)).amount), 100);
  assert.equal(
    (
      await run(
        "select * from request_history where request_id=$1 order by id desc",
        [r],
      )
    ).rows[0].actor_name,
    "Administrativo",
  );
  await as(A);
  assert.equal(
    (await run("select * from fiscal_documents where request_id=$1", [r])).rows
      .length,
    0,
  );
  assert.equal(
    (await run("select * from storage.objects where name=$1", [f.path])).rows
      .length,
    0,
  );
});
test("enfileira só SC e liberação para cada dispositivo do supervisor", async () => {
  const keys = JSON.stringify({ auth: "a".repeat(22), p256dh: "b".repeat(87) });
  const devices = ["https://fcm.googleapis.com/supervisor-b", "https://web.push.apple.com/supervisor-b"];
  const adminDevice = "https://fcm.googleapis.com/administrativo-teste";
  async function register(endpoint) {
    await run("insert into public.push_devices(endpoint,keys) values($1,$2)", [endpoint, keys]);
  }
  const r = crypto.randomUUID(), refused = crypto.randomUUID(), cancelled = crypto.randomUUID();
  await as(ADMIN);
  await register(adminDevice);
  await as(B);
  for (const endpoint of devices) await register(endpoint);
  for (const id of [r, refused, cancelled]) await submit(id, []);

  await as(ADMIN);
  await act(r, "analisar");
  await act(r, "corrigir", { value: "Rever a quantidade" });
  await as(B);
  await submit(r, [], base, (await value(r)).version);
  await as(ADMIN);
  await act(r, "analisar");
  const scVersion = (await value(r)).version;
  await act(r, "sc", { value: "00471" }, scVersion);
  await assert.rejects(act(r, "sc", { value: "00471" }, scVersion));
  await assert.rejects(act(r, "sc", { value: "00471" }));
  await act(r, "aprovar");
  await act(r, "pc", { value: "00682" });
  const releaseVersion = (await value(r)).version;
  await act(r, "liberar", {}, releaseVersion);
  await assert.rejects(act(r, "liberar", {}, releaseVersion));
  await assert.rejects(act(r, "liberar"));
  await act(r, "aguardar");
  await act(r, "documentar", {
    invoice: "14", issued: "2026-12-03", amount: "100",
    boleto_received: false, sent_finance: false,
  });
  await act(r, "finalizar");
  await act(refused, "analisar");
  await act(refused, "sc", { value: "00472" });
  await act(refused, "recusar", { value: "Verba indisponível" });
  await act(cancelled, "cancelar", { value: "Compra cancelada" });

  await pg.exec("set role service_role");
  const jobs = (await run(
    "select endpoint, request_id, message, notice < 0 as sc_only from public.claim_push() where request_id in ($1,$2,$3) order by message",
    [r, refused, cancelled],
  )).rows;
  const supervisorPushes = [
    { request_id: r, message: "Compra liberada · PC 00682", sc_only: false },
    { request_id: r, message: "SC 00471 registrada no SAP · aguardando aprovação", sc_only: true },
    { request_id: refused, message: "SC 00472 registrada no SAP · aguardando aprovação", sc_only: true },
  ];
  assert.deepEqual(jobs.filter(job => job.endpoint === adminDevice).map(job => job.request_id).sort(),
    [r, r, refused, cancelled].sort());
  assert.equal(jobs.length, 4 + devices.length * supervisorPushes.length);
  for (const endpoint of devices) {
    assert.deepEqual(jobs.filter(job => job.endpoint === endpoint).map(({ endpoint, ...job }) => job),
      supervisorPushes);
  }
  assert.equal((await run("select * from public.claim_push()")).rows.length, 0);

  await as(B);
  const notices = (await run(
    "select message from public.notifications where request_id in ($1,$2,$3) order by id",
    [r, refused, cancelled],
  )).rows.map(({ message }) => message);
  assert.deepEqual(notices, [
    "Análise iniciada", "Correção solicitada · Rever a quantidade", "Análise iniciada",
    "Aprovada no SAP · aguarde a liberação da compra", "Compra liberada · PC 00682",
    "Análise iniciada", "Recusa no SAP · Verba indisponível", "Cancelada · Compra cancelada",
  ]);
  assert.equal((await value(r)).status, "finalizada");
});

test("compras retroativas permanecem separadas e nunca liberadas", async () => {
  const r = crypto.randomUUID();
  const data = {
    ...base,
    retro: true,
    supervisor: A,
    purchase_date: "2026-12-02",
    exception_reason: "Falha de procedimento",
  };
  await as(A);
  await assert.rejects(submit(r, [], data), /Acesso/);
  await as(ADMIN);
  await submit(r, [await proof(r, ADMIN)], data);
  assert.equal((await value(r)).origin, "retroativa");
  await assert.rejects(act(r, "liberar"));
});
test("CSV para Excel mantém aspas, acentos e neutraliza fórmulas", () => {
  assert.equal(
    csv([
      ["Valor", "Cotação"],
      ["=1+1", 'Peça "A"; caixa'],
    ]),
    '\uFEFF"Valor";"Cotação"\r\n"\'=1+1";"Peça ""A""; caixa"',
  );
});
