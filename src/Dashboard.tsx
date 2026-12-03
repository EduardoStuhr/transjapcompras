import { useState } from "react";
import { ChevronRight, Download, Plus, SlidersHorizontal } from "lucide-react";
import {
  db,
  message,
  money,
  priorities,
  reqNo,
  statuses,
  timestamp,
  type Profile,
  type RequestRow,
  type Fiscal,
} from "./data";
import { csv } from "./csv";
type Filters = Record<string, string>;
export function Dashboard({
  rows,
  user,
  people,
  home,
  open,
  create,
}: {
  rows: RequestRow[];
  user: Profile;
  people: Profile[];
  home: boolean;
  open: (r: RequestRow) => void;
  create: () => void;
}) {
  const admin = user.role === "administrativo";
  const [filters, setFilters] = useState<Filters>({}),
    [retro, setRetro] = useState(false),
    [error, fail] = useState("");
  const regular = rows.filter((r) => r.origin === "regular"),
    base = retro ? rows.filter((r) => r.origin === "retroativa") : regular;
  const subject = (s: string) => s.trim().toLocaleLowerCase("pt-BR");
  const filtered = base.filter((r) =>
    Object.entries(filters).every(([k, v]) => {
      if (!v) return true;
      const day = new Date(r.created_at).toLocaleDateString("sv-SE");
      if (k === "start") return day >= v;
      if (k === "end") return day <= v;
      if (k === "search")
        return [reqNo(r.number), r.sc, r.pc, r.supplier].some(
          (x) => x && subject(x).includes(subject(v)),
        );
      if (k === "supplier" || k === "cost_center")
        return subject(r[k]).includes(subject(v));
      return String(r[k as keyof RequestRow]) === v;
    }),
  );
  const shown = home && !admin ? regular.slice(0, 5) : filtered;
  const counts = admin
    ? [
        ["Novas", "recebida"],
        ["Urgentes", "urgentes"],
        ["Aguardando aprovação", "sap"],
        ["Aprovadas sem PC", "sem_pc"],
        ["Liberadas", "liberada"],
        ["Aguardando documentação", "nota"],
        ["Finalizadas", "finalizada"],
      ]
    : [
        ["Em andamento", "ativas"],
        ["Compras liberadas", "liberada"],
      ];
  const count = (k: string) =>
    regular.filter((r) =>
      k === "urgentes"
        ? r.priority !== "Normal" &&
          !["cancelada", "recusada", "finalizada"].includes(r.status)
        : k === "ativas"
          ? ![
              "liberada",
              "cancelada",
              "recusada",
              "finalizada",
              "nota",
            ].includes(r.status)
          : k === "sem_pc"
            ? r.status === "aprovada" && !r.pc
            : r.status === k,
    ).length;
  function filter(
    k: string,
    label: string,
    choices?: [string, string][],
    type = "text",
  ) {
    const props = {
      value: filters[k] ?? "",
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setFilters({ ...filters, [k]: e.target.value }),
    };
    return (
      <label>
        {label}
        {choices ? (
          <select {...props}>
            <option value="">Todos</option>
            {choices.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <input {...props} type={type} />
        )}
      </label>
    );
  }
  const person = (id: string) =>
    people.find((p) => p.id === id)?.name ?? user.name;
  async function download() {
    try {
      const documents = new Map<string, Fiscal>();
      for (let i = 0; i < filtered.length; i += 100) {
        const { data, error } = await db
          .from("fiscal_documents")
          .select("*")
          .in(
            "request_id",
            filtered.slice(i, i + 100).map((r) => r.id),
          );
        if (error) throw error;
        for (const f of data) documents.set(f.request_id, f);
      }
      const head = [
        "Requisição",
        "Origem",
        "Data de registro",
        "Supervisor",
        "Fornecedor",
        "Material ou serviço",
        "Centro de custo",
        "Prioridade",
        "Status",
        "Valor estimado (R$)",
        "SC",
        "PC",
        "Data da compra",
        "Motivo da ausência de autorização",
        "Nota fiscal",
        "Emissão",
        "Valor fiscal (R$)",
        "Vencimento",
        "Boleto recebido",
        "Encaminhado ao financeiro",
        "Divergência",
      ];
      const content = csv([
        head,
        ...filtered.map((r) => {
          const f = documents.get(r.id);
          return [
            reqNo(r.number),
            retro ? "Compra sem autorização prévia" : "Requisição",
            timestamp(r.created_at),
            person(r.supervisor),
            r.supplier,
            r.request_items.description,
            r.cost_center,
            r.priority,
            statuses[r.status],
            r.amount.toFixed(2).replace(".", ","),
            r.sc,
            r.pc,
            r.purchase_date,
            r.exception_reason,
            f?.invoice ?? "",
            f?.issued ?? "",
            f ? f.amount.toFixed(2).replace(".", ",") : "",
            f?.due ?? "",
            f ? (f.boleto_received ? "Sim" : "Não") : "",
            f ? (f.sent_finance ? "Sim" : "Não") : "",
            f ? (Number(f.amount) !== Number(r.amount) ? "Sim" : "Não") : "",
          ];
        }),
      ]);
      const url = URL.createObjectURL(
        new Blob([content], { type: "text/csv;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = retro ? "compras-sem-autorizacao.csv" : "requisicoes.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      fail(message(e));
    }
  }
  return (
    <>
      <div className="heading">
        <div>
          <p className="eyebrow">{admin ? "Administrativo" : "Supervisor"}</p>
          <h1>
            {home
              ? admin
                ? "Painel de compras"
                : "Minhas requisições"
              : "Minhas compras"}
          </h1>
        </div>
        {(home || admin) && (
          <button className="primary" onClick={create}>
            <Plus size={20} />
            {admin ? "Registrar compra sem autorização" : "Nova requisição"}
          </button>
        )}
      </div>
      {home && (
        <div className="metrics">
          {counts.map(([label, k]) => (
            <div key={k}>
              <b>{count(k)}</b>
              <span>{label}</span>
            </div>
          ))}
        </div>
      )}
      {(admin || !home) && (
        <div className="tabs">
          {["Requisições", "Sem autorização"].map((t, i) => (
            <button
              key={t}
              aria-pressed={retro === Boolean(i)}
              onClick={() => {
                setRetro(Boolean(i));
                setFilters({});
              }}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      <section className="sheet">
        <div className="heading">
          <h2>
            {home && !admin
              ? "Últimas requisições"
              : retro
                ? "Compras sem autorização"
                : "Requisições"}
          </h2>
          {admin && (
            <button onClick={download}>
              <Download size={16} /> CSV
            </button>
          )}
        </div>
        {(admin || !home) && (
          <>
            <label>
              Pesquisar
              <input
                type="search"
                placeholder="Requisição, SC, PC ou fornecedor"
                value={filters.search ?? ""}
                onChange={(e) =>
                  setFilters({ ...filters, search: e.target.value })
                }
              />
            </label>
            <details>
              <summary>
                <SlidersHorizontal size={16} /> Filtros
              </summary>
              <div className="filters">
                {admin &&
                  filter(
                    "supervisor",
                    "Supervisor",
                    people
                      .filter((p) => p.role === "supervisor")
                      .map((p) => [p.id, p.name]),
                  )}
                {filter("supplier", "Fornecedor")}
                {filter("cost_center", "Equipamento ou centro de custo")}
                {filter("status", "Status", Object.entries(statuses))}
                {filter(
                  "priority",
                  "Prioridade",
                  priorities.map((p) => [p, p]),
                )}
                {filter("start", "De", undefined, "date")}
                {filter("end", "Até", undefined, "date")}
                <button onClick={() => setFilters({})}>Limpar filtros</button>
              </div>
            </details>
          </>
        )}
        {!shown.length ? (
          <p className="empty">
            Nenhuma requisição{" "}
            {Object.values(filters).some(Boolean)
              ? "encontrada para os filtros."
              : "registrada."}
          </p>
        ) : (
          <table className={"requests " + (admin ? "desktop-table" : "cards")}>
            <thead>
              <tr>
                <th>Requisição</th>
                <th>Fornecedor</th>
                <th>Valor</th>
                <th>Status</th>
                <th>
                  <span className="sr">Detalhes</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td>
                    <small>{reqNo(r.number)}</small>
                    {r.priority === "Emergencial" && (
                      <small className="urgent">Emergencial</small>
                    )}
                  </td>
                  <td>
                    <b>{r.supplier}</b>
                    <small>{r.request_items.description}</small>
                  </td>
                  <td>{money(r.amount)}</td>
                  <td>
                    <span className={"status " + r.status}>
                      {statuses[r.status]}
                    </span>
                  </td>
                  <td>
                    <button
                      aria-label={"Abrir " + reqNo(r.number)}
                      onClick={() => open(r)}
                    >
                      <ChevronRight size={18} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </>
  );
}
