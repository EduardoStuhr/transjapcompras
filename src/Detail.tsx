import { useState, useEffect } from "react";
import {
  db,
  reqNo,
  statuses,
  money,
  itemCents,
  timestamp,
  message,
  isReleased,
  openFile,
  upload,
  type RequestRow,
  type Profile,
  type Attachment,
  type HistoryEntry,
  type Fiscal,
} from "./data";
import { Files } from "./Form";
const actionLabels: Record<string, string> = {
  analisar: "Iniciar análise",
  corrigir: "Solicitar correção",
  sc: "Registrar SC",
  aprovar: "Registrar aprovação no SAP",
  recusar: "Registrar recusa no SAP",
  pc: "Registrar PC",
  liberar: "Liberar compra",
  aguardar: "Aguardar nota fiscal",
  documentar: "Registrar documentação fiscal",
  finalizar: "Finalizar requisição",
  cancelar: "Cancelar requisição",
};
const options: Record<string, string[]> = {
  recebida: ["analisar", "cancelar"],
  analise: ["sc", "corrigir", "cancelar"],
  correcao: ["cancelar"],
  sap: ["aprovar", "recusar", "cancelar"],
  aprovada: ["pc", "liberar", "cancelar"],
  liberada: ["aguardar", "documentar"],
  nota: ["documentar", "finalizar"],
};
export function Detail({
  r,
  user,
  owner,
  refresh,
  correct,
  receipt,
}: {
  r: RequestRow;
  user: Profile;
  owner: string;
  refresh: () => Promise<void>;
  correct: () => void;
  receipt: boolean;
}) {
  const admin = user.role === "administrativo";
  const [history, hist] = useState<HistoryEntry[]>([]),
    [files, attachments] = useState<Attachment[]>([]),
    [fiscal, invoice] = useState<Fiscal | null>(null);
  const [action, select] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [ready, loaded] = useState(false);
  const [nf, setNf] = useState<File[]>([]),
    [boleto, setBoleto] = useState<File[]>([]),
    [preN, prepN] = useState(false),
    [preB, prepB] = useState(false);
  useEffect(() => {
    let active = true;
    loaded(false);
    fail("");
    Promise.all([
      db.from("request_history").select("*").eq("request_id", r.id).order("id"),
      db
        .from("request_attachments")
        .select("path,name,kind")
        .eq("request_id", r.id),
      db
        .from("fiscal_documents")
        .select("*")
        .eq("request_id", r.id)
        .maybeSingle(),
    ])
      .then(([h, a, f]) => {
        if (!active) return;
        const err = h.error || a.error || f.error;
        if (err) {
          fail(message(err));
          return;
        }
        hist(h.data ?? []);
        attachments(a.data ?? []);
        invoice(f.data);
        loaded(true);
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
    };
  }, [r.id, r.version]);
  async function run(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const values: Record<string, unknown> = Object.fromEntries(
      new FormData(e.currentTarget),
    );
    wait(true);
    fail("");
    try {
      if (action === "documentar") {
        values.boleto_received = Boolean(values.boleto_received);
        values.sent_finance = Boolean(values.sent_finance);
        values.nf = await upload(nf, user.id, r.id);
        values.boleto = await upload(boleto, user.id, r.id);
      }
      const { error } = await db.rpc("advance_request", {
        r: r.id,
        expected: r.version,
        action,
        data: values,
      });
      if (error) throw error;
      select("");
      setNf([]);
      setBoleto([]);
      await refresh();
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  const metadata: [string, unknown][] = [
    ["Supervisor", owner],
    ["Recebida em", timestamp(r.created_at)],
    ["Material ou serviço", !r.request_items.items && r.request_items.description],
    ["Quantidade", !r.request_items.items && r.request_items.quantity],
    ["Valor estimado", money(r.amount)],
    ["Equipamento ou centro de custo", r.cost_center],
    ["Prioridade", r.priority],
    ["Justificativa", r.reason],
    ["Motivo da emergência", r.emergency_reason],
    ["Data de necessidade", r.needed_on],
    ["Pagamento", r.terms],
    ["Contato", r.contact],
    ["Observações", r.notes],
    ["SC", r.sc],
    ["PC", (admin || isReleased(r.status)) && r.pc],
    ["Data da compra", r.purchase_date],
    ["Ausência de autorização", r.exception_reason],
  ];
  const share =
    "TRANSJAP — COMPRA LIBERADA\n\nRequisição: " +
    reqNo(r.number) +
    "\nPedido de Compra: " +
    r.pc +
    "\nFornecedor: " +
    r.supplier +
    "\nMaterial: " +
    r.request_items.description +
    "\nValor autorizado: " +
    money(r.amount) +
    "\n\nCompra liberada. O fornecedor poderá ser autorizado a realizar o fornecimento conforme as condições aprovadas.";
  return (
    <article className="sheet">
      <header>
        <p className="eyebrow">{reqNo(r.number)}</p>
        <h1>{r.supplier}</h1>
        <span className={"status " + r.status}>{statuses[r.status]}</span>
      </header>
      {receipt && (
        <div className="success" role="status">
          {r.origin === "retroativa"
            ? "Registro de compra fora do procedimento recebido."
            : "Requisição recebida. Aguarde a liberação do pedido de compra antes de confirmar a compra com o fornecedor."}
        </div>
      )}
      {r.priority === "Emergencial" && (
        <p className="urgent">Prioridade emergencial</p>
      )}
      <dl>
        {metadata
          .filter(
            ([, v]) => v !== null && v !== undefined && v !== false && v !== "",
          )
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{String(v)}</dd>
            </div>
          ))}
      </dl>
      {r.request_items.items && (
        <section>
          <h2>Peças e serviços</h2>
          <ul className="request-item-list">
            {r.request_items.items.map((item, index) => (
              <li key={index}>
                <strong>{item.description}</strong>
                <span>
                  {Number(item.quantity).toLocaleString("pt-BR", { maximumFractionDigits: 3 })}
                  {" × "}{money(Number(item.unit_price))}
                </span>
                <strong>{money(itemCents(item) / 100)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {r.status === "correcao" && !admin && (
        <button className="primary" onClick={correct}>
          Corrigir requisição
        </button>
      )}
      {r.pc && isReleased(r.status) && (
        <a
          className="button"
          href={"https://wa.me/?text=" + encodeURIComponent(share)}
          rel="noreferrer"
          target="_blank"
        >
          Compartilhar liberação pelo WhatsApp
        </a>
      )}
      <h2>Anexos</h2>
      {files.map((f) => (
        <button
          className="attachment"
          key={f.path}
          onClick={() => openFile(f.path).catch((e) => fail(message(e)))}
        >
          {f.kind === "orcamento"
            ? "Orçamento"
            : f.kind === "nf"
              ? "Nota fiscal"
              : "Boleto"}{" "}
          · {f.name}
        </button>
      ))}
      {admin && fiscal && (
        <section>
          <h2>Documentação fiscal</h2>
          <dl>
            {[
              ["Nota fiscal", fiscal.invoice],
              ["Emissão", fiscal.issued],
              ["Valor da nota", money(fiscal.amount)],
              ["Vencimento", fiscal.due ?? "—"],
              ["Boleto recebido", fiscal.boleto_received ? "Sim" : "Não"],
              ["Enviado ao financeiro", fiscal.sent_finance ? "Sim" : "Não"],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {Number(r.amount) !== Number(fiscal.amount) && (
            <p role="alert">
              Divergência de valor. Valor autorizado de {money(r.amount)} e nota
              fiscal de {money(fiscal.amount)}.
            </p>
          )}
        </section>
      )}
      {admin && ready && options[r.status] && (
        <section>
          <h2>Ações administrativas</h2>
          <form className="fields" onSubmit={run}>
            <fieldset disabled={busy}>
              <label>
                Ação
                <select
                  required
                  value={action}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">Selecione a ação</option>
                  {options[r.status]
                    .filter(
                      (a) =>
                        (a !== "liberar" || r.pc) &&
                        (a !== "finalizar" || fiscal),
                    )
                    .map((a) => (
                      <option value={a} key={a}>
                        {actionLabels[a]}
                      </option>
                    ))}
                </select>
              </label>
              {["sc", "pc", "recusar", "corrigir", "cancelar"].includes(
                action,
              ) && (
                <label>
                  {action === "sc"
                    ? "Número da SC"
                    : action === "pc"
                      ? "Número do PC"
                      : "Justificativa"}
                  <input key={action} name="value" required />
                </label>
              )}
              {action === "documentar" && (
                <div className="fields">
                  <label>
                    Número da nota fiscal
                    <input
                      name="invoice"
                      required
                      defaultValue={fiscal?.invoice}
                    />
                  </label>
                  <label>
                    Data de emissão
                    <input
                      type="date"
                      name="issued"
                      required
                      defaultValue={fiscal?.issued}
                    />
                  </label>
                  <label>
                    Valor da nota fiscal (R$)
                    <input
                      type="number"
                      min=".01"
                      step=".01"
                      name="amount"
                      required
                      defaultValue={fiscal?.amount}
                    />
                  </label>
                  <label>
                    Data de vencimento
                    <input type="date" name="due" defaultValue={fiscal?.due} />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      name="boleto_received"
                      defaultChecked={fiscal?.boleto_received}
                    />
                    Boleto recebido
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      name="sent_finance"
                      defaultChecked={fiscal?.sent_finance}
                    />
                    Encaminhado ao financeiro
                  </label>
                  <Files
                    files={nf}
                    onChange={setNf}
                    caption="Nota fiscal"
                    busyChanged={prepN}
                  />
                  <Files
                    files={boleto}
                    onChange={setBoleto}
                    caption="Boleto"
                    busyChanged={prepB}
                  />
                </div>
              )}
              {action && (
                <button className="primary" disabled={preN || preB || busy}>
                  {busy ? "Registrando…" : actionLabels[action]}
                </button>
              )}
            </fieldset>
          </form>
        </section>
      )}
      <h2>Histórico</h2>
      {!ready && !error && <p>Carregando histórico…</p>}
      <ol className="timeline">
        {history.map((h) => (
          <li key={h.id}>
            <b>{h.description}</b>
            <small>
              {h.actor_name} · {timestamp(h.created_at)}
            </small>
          </li>
        ))}
      </ol>
      {error && <p role="alert">{error}</p>}
    </article>
  );
}
