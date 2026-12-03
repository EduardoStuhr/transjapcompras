import { useEffect, useRef, useState } from "react";
import { get, set, del } from "idb-keyval";
import { Camera, Paperclip, Plus, Trash2 } from "lucide-react";
import {
  db,
  itemCents,
  money,
  message,
  prepareFile,
  priorities,
  upload,
  type Profile,
  type PurchaseItem,
  type RequestRow,
} from "./data";
import { fleetOptions } from "./fleet";

type Values = Record<string, string>;
interface Draft {
  id: string;
  fields: Values;
  files: File[];
  items?: PurchaseItem[];
}
const blankItem: PurchaseItem = { description: "", quantity: "1", unit_price: "" };
const searchKey = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toUpperCase();

function SuggestionField({
  name,
  label,
  suggestionsLabel,
  value,
  onChange,
  options,
  matches,
  limit,
}: {
  name: string;
  label: string;
  suggestionsLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  matches: (option: string, query: string) => boolean;
  limit?: number;
}) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !field.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeOutside, true);
    return () => document.removeEventListener("pointerdown", closeOutside, true);
  }, [open]);

  const query = searchKey(value);
  const suggestions = open && query
    ? options.filter((option) => option !== value && matches(searchKey(option), query)).slice(0, limit)
    : [];

  return (
    <div ref={field}
      onBlur={(event) => {
        // A tap on Safari may blur the input without focusing the suggestion.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <label>
        {label}
        <input name={name} value={value} autoComplete="off" required
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
        />
      </label>
      {suggestions.length > 0 && (
        <ul className="suggestion-options" aria-label={suggestionsLabel}>
          {suggestions.map((option) => (
            <li key={option}>
              <button type="button" onClick={() => {
                onChange(option);
                setOpen(false);
              }}>
                {option}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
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
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const latest = useRef<Draft | null>(null),
    sending = useRef(false);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    async function loadSuppliers() {
      const names: string[] = [];
      for (let offset = 0; active; offset += 500) {
        const { data, error } = await db.from("suppliers").select("name").order("name").range(offset, offset + 499);
        if (!active || error) return;
        names.push(...data.map(({ name }) => name));
        if (data.length < 500) {
          setSuppliers(names);
          return;
        }
      }
    }
    void loadSuppliers();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    const fields: Values = { priority: "Normal" };
    if (edit) {
      for (const [k, v] of Object.entries(edit))
        if (v != null && typeof v !== "object") fields[k] = String(v);
      fields.description = edit.request_items.description;
      fields.quantity = String(edit.request_items.quantity ?? "");
    }
    const blank: Draft = { id: edit?.id ?? crypto.randomUUID(), fields, files: [], items: edit?.request_items.items ?? undefined };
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
  const legacyQuantity = d.fields.quantity || "1";
  const legacyPrice = (Number(d.fields.amount) / Number(legacyQuantity)).toFixed(2);
  const legacyItem = { description: d.fields.description ?? "", quantity: legacyQuantity, unit_price: legacyPrice };
  if (!d.fields.amount || itemCents(legacyItem) !== Math.round(Number(d.fields.amount) * 100)) {
    legacyItem.unit_price = "";
  }
  const items = d.items ?? [legacyItem];
  const total = items.reduce((sum, item) => sum + itemCents(item), 0);
  const supplier = d.fields.supplier ?? "";
  function changeField(name: string, value: string) {
    change({ fields: { ...latest.current!.fields, [name]: value } });
  }
  function changeItem(index: number, name: keyof PurchaseItem, value: string) {
    change({ items: items.map((item, i) => i === index ? { ...item, [name]: value } : item) });
  }
  function field(name: string, label: string, type = "text", required = true) {
    const props = {
      name,
      required,
      value: d.fields[name] ?? "",
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => changeField(name, e.target.value),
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
      if (!supplier.trim() || items.some((item) => !item.description.trim()) || total <= 0 || total >= 1e14)
        throw new Error("Informe o fornecedor e confira os itens e o valor total da requisição.");
      if (!navigator.onLine)
        throw new Error(
          "Sem conexão. Seu rascunho está neste dispositivo. Tente novamente quando houver sinal.",
        );
      await writes.current;
      const files = await upload(d.files, user.id, d.id);
      const { error } = await db.rpc("submit_request", {
        r: d.id,
        data: { ...d.fields, supplier: supplier.trim(), items, retro },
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
          <SuggestionField
            name="supplier"
            label="Fornecedor"
            suggestionsLabel="Sugestões de fornecedores"
            value={supplier}
            onChange={(name) => changeField("supplier", name.toLocaleUpperCase("pt-BR"))}
            options={suppliers}
            matches={(option, query) => option.startsWith(query)}
            limit={8}
          />
          <section className="purchase-items" aria-labelledby="purchase-items-title">
            <h2 id="purchase-items-title">Peças e serviços</h2>
            {items.map((item, index) => (
              <fieldset className="purchase-item fields" key={index}>
                <legend>Item {index + 1}</legend>
                <label>
                  Material ou serviço
                  <input value={item.description} onChange={(event) => changeItem(index, "description", event.target.value)} required />
                </label>
                <div className="item-pricing">
                  <label>
                    Quantidade
                    <input type="number" inputMode="decimal" min="0.001" max="999999999.999" step="0.001"
                      value={item.quantity} onChange={(event) => changeItem(index, "quantity", event.target.value)} required />
                  </label>
                  <label>
                    Valor unitário (R$)
                    <input type="number" inputMode="decimal" min="0" max="999999999.99" step="0.01"
                      value={item.unit_price} onChange={(event) => changeItem(index, "unit_price", event.target.value)} required />
                  </label>
                </div>
                <div className="item-footer">
                  <strong>Subtotal {money(itemCents(item) / 100)}</strong>
                  {items.length > 1 && <button type="button" aria-label={`Remover item ${index + 1}`}
                    onClick={() => change({ items: items.filter((_, i) => i !== index) })}><Trash2 size={18} /> Remover</button>}
                </div>
              </fieldset>
            ))}
            <div className="item-footer">
              <button type="button" disabled={items.length >= 200} onClick={() => change({ items: [...items, blankItem] })}>
                <Plus size={18} /> Adicionar item
              </button>
              <strong>Valor total {money(total / 100)}</strong>
            </div>
          </section>
          <SuggestionField
            name="cost_center"
            label="Frotas, obras ou centros de custo"
            suggestionsLabel="Sugestões de frotas"
            value={d.fields.cost_center ?? ""}
            onChange={(value) => changeField("cost_center", value)}
            options={fleetOptions}
            matches={(option, query) => option.includes(query)}
          />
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
          {edit && <p>Os anexos existentes serão mantidos.</p>}
          <Files
            caption={
              retro
                ? "Documentação da compra (opcional)"
                : "Evidência do orçamento (opcional)"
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
