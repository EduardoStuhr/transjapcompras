import { useEffect, useRef, useState } from "react";
import { get, set, del } from "idb-keyval";
import { Camera, Paperclip, Trash2 } from "lucide-react";
import {
  db,
  message,
  prepareFile,
  priorities,
  upload,
  type Profile,
  type RequestRow,
} from "./data";

type Values = Record<string, string>;
interface Draft {
  id: string;
  fields: Values;
  files: File[];
}
export function Files({
  files,
  onChange,
  caption = "Anexos",
  busyChanged,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  caption?: string;
  busyChanged?: (busy: boolean) => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<File | null>(null),
    [url, setUrl] = useState("");
  useEffect(() => {
    if (!preview) {
      setUrl("");
      return;
    }
    const u = URL.createObjectURL(preview);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [preview]);
  async function add(input: HTMLInputElement) {
    const added = Array.from(input.files ?? []);
    input.value = "";
    setError("");
    setBusy(true);
    busyChanged?.(true);
    try {
      if (added.length + files.length > 8)
        throw new Error("Selecione até oito anexos.");
      onChange([...files, ...(await Promise.all(added.map(prepareFile)))]);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      busyChanged?.(false);
    }
  }
  return (
    <fieldset disabled={busy}>
      <legend>{caption}</legend>
      <div className="file-actions">
        <label className="file">
          <Camera /> Fotografar
          <input
            type="file"
            aria-label="Fotografar documento"
            accept="image/*"
            capture="environment"
            onChange={(e) => void add(e.target)}
          />
        </label>
        <label className="file">
          <Paperclip /> Selecionar
          <input
            type="file"
            aria-label={"Selecionar " + caption}
            multiple
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => void add(e.target)}
          />
        </label>
      </div>
      {busy && <p role="status">Preparando arquivo…</p>}
      {error && <p role="alert">{error}</p>}
      {files.map((f, i) => (
        <div className="file-row" key={i}>
          <button type="button" onClick={() => setPreview(f)}>
            {f.name}
          </button>
          <button
            type="button"
            aria-label={"Remover " + f.name}
            onClick={() => {
              if (preview === f) setPreview(null);
              onChange(files.filter((_, j) => j !== i));
            }}
          >
            <Trash2 size={18} />
          </button>
        </div>
      ))}
      {url && preview && (
        <div className="preview">
          {preview.type === "application/pdf" ? (
            <>
              <iframe src={url} title={preview.name} />
              <a href={url} target="_blank" rel="noreferrer">
                Abrir PDF
              </a>
            </>
          ) : (
            <img src={url} alt={preview.name} />
          )}
          <button type="button" onClick={() => setPreview(null)}>
            Fechar visualização
          </button>
        </div>
      )}
    </fieldset>
  );
}
export function RequestForm({
  user,
  people,
  edit,
  onSent,
}: {
  user: Profile;
  people: Profile[];
  edit?: RequestRow;
  onSent: (id: string) => void;
}) {
  const retro = user.role === "administrativo";
  const key =
    "transjap:draft:" +
    user.id +
    ":" +
    (edit ? edit.id + ":" + edit.version : retro ? "retro" : "nova");
  const [draft, update] = useState<Draft | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [preparing, setPreparing] = useState(false);
  const latest = useRef<Draft | null>(null),
    sending = useRef(false);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    const fields: Values = { priority: "Normal" };
    if (edit) {
      for (const [k, v] of Object.entries(edit))
        if (v != null && typeof v !== "object") fields[k] = String(v);
      fields.description = edit.request_items.description;
      fields.quantity = String(edit.request_items.quantity ?? "");
    }
    const blank = { id: edit?.id ?? crypto.randomUUID(), fields, files: [] };
    get<Draft>(key)
      .then((d) => {
        if (active) {
          latest.current = d ?? blank;
          update(latest.current);
        }
      })
      .catch(() => {
        if (active) {
          latest.current = blank;
          update(blank);
          setError("O navegador não conseguiu recuperar o rascunho.");
        }
      });
    return () => {
      active = false;
    };
  }, [key]);
  function change(delta: Partial<Draft>) {
    if (!latest.current) return;
    const next = { ...latest.current, ...delta };
    latest.current = next;
    update(next);
    writes.current = writes.current
      .then(() => set(key, next))
      .catch(() => setError("Falha ao salvar rascunho neste dispositivo."));
  }
  if (!draft) return <p>Recuperando formulário…</p>;
  const d = draft;
  function field(name: string, label: string, type = "text", required = true) {
    const props = {
      name,
      required,
      value: d.fields[name] ?? "",
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) =>
        change({
          fields: { ...latest.current!.fields, [name]: e.target.value },
        }),
    };
    return (
      <label>
        {label}
        {type === "textarea" ? (
          <textarea {...props} rows={2} />
        ) : (
          <input
            {...props}
            type={type}
            min={type === "number" ? "0.01" : undefined}
            step={type === "number" ? "0.01" : undefined}
          />
        )}
      </label>
    );
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      if (!navigator.onLine)
        throw new Error(
          "Sem conexão. Seu rascunho está neste dispositivo. Tente novamente quando houver sinal.",
        );
      if (!edit && !d.files.length)
        throw new Error("Inclua a evidência do orçamento.");
      await writes.current;
      const files = await upload(d.files, user.id, d.id);
      const { error } = await db.rpc("submit_request", {
        r: d.id,
        data: { ...d.fields, retro },
        files,
        expected: edit?.version ?? 0,
      });
      if (error) throw error;
      await del(key).catch(() => {});
      onSent(d.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }
  return (
    <form className="sheet form" onSubmit={submit}>
      <header>
        <p className="eyebrow">
          {" "}
          {user.name} · {new Date().toLocaleDateString("pt-BR")}
        </p>
        <h1>
          {edit
            ? "Corrigir requisição"
            : retro
              ? "Compra sem autorização"
              : "Nova requisição"}
        </h1>
      </header>
      <fieldset disabled={busy}>
        <div className="fields">
          {retro && (
            <>
              <label>
                Supervisor responsável
                <select
                  required
                  value={d.fields.supervisor ?? ""}
                  onChange={(e) =>
                    change({
                      fields: { ...d.fields, supervisor: e.target.value },
                    })
                  }
                >
                  <option value="">Selecione</option>
                  {people
                    .filter((p) => p.role === "supervisor")
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              {field("purchase_date", "Data da compra", "date")}
              {field(
                "exception_reason",
                "Motivo da ausência de autorização",
                "textarea",
              )}
            </>
          )}
          {field("supplier", "Fornecedor")}
          {field("description", "Material ou serviço")}
          {field("quantity", "Quantidade (quando aplicável)", "number", false)}
          {field("amount", "Valor total estimado (R$)", "number")}
          {field(
            "cost_center",
            "Equipamento, veículo, obra ou centro de custo",
          )}
          <label>
            Prioridade
            <select
              value={d.fields.priority}
              onChange={(e) =>
                change({ fields: { ...d.fields, priority: e.target.value } })
              }
            >
              {priorities.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          {d.fields.priority === "Emergencial" &&
            field("emergency_reason", "Motivo da emergência", "textarea")}
          {field("reason", "Justificativa resumida", "textarea")}
          <details>
            <summary>Informações opcionais</summary>
            <div className="fields">
              {field("needed_on", "Data de necessidade", "date", false)}
              {field("terms", "Condição de pagamento", "text", false)}
              {field("contact", "Contato do fornecedor", "text", false)}
              {field("notes", "Observações", "textarea", false)}
            </div>
          </details>
          {edit && <p>O orçamento original será mantido no histórico.</p>}
          <Files
            caption={
              retro ? "Documentação da compra" : "Evidência do orçamento"
            }
            files={d.files}
            onChange={(files) => change({ files })}
            busyChanged={setPreparing}
          />
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy || preparing}>
        {busy
          ? "Enviando…"
          : edit
            ? "Reenviar requisição"
            : retro
              ? "Registrar compra"
              : "Enviar requisição"}
      </button>
    </form>
  );
}
