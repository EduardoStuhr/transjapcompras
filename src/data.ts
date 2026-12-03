import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url && key);
export const db = createClient(
  url || "https://unconfigured.invalid",
  key || "unconfigured",
);
export const statuses: Record<string, string> = {
  recebida: "Recebida",
  analise: "Em análise",
  correcao: "Aguardando correção",
  sap: "Aguardando aprovação no SAP",
  aprovada: "Aprovada — aguardando PC",
  recusada: "Recusada",
  liberada: "Liberada para compra",
  nota: "Aguardando nota fiscal",
  finalizada: "Finalizada",
  cancelada: "Cancelada",
  sem_autorizacao: "Sem autorização prévia",
};
export const priorities = ["Normal", "Urgente", "Emergencial"];
export const money = (v: number | string) =>
  Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const reqNo = (n: number) => "REQ-" + String(n).padStart(6, "0");
export const timestamp = (v: string) =>
  new Date(v).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
export const isReleased = (s: string) =>
  ["liberada", "nota", "finalizada"].includes(s);
export const message = (e: unknown) =>
  e && typeof e === "object" && "message" in e
    ? String(e.message)
    : "Não foi possível concluir. Tente novamente.";
export interface Profile {
  id: string;
  name: string;
  role: string;
}
export interface RequestRow {
  id: string;
  number: number;
  supervisor: string;
  created_at: string;
  updated_at: string;
  version: number;
  origin: string;
  status: string;
  supplier: string;
  amount: number;
  cost_center: string;
  priority: string;
  reason: string;
  emergency_reason: string | null;
  needed_on: string | null;
  terms: string | null;
  contact: string | null;
  notes: string | null;
  purchase_date: string | null;
  exception_reason: string | null;
  sc: string | null;
  pc: string | null;
  request_items: { description: string; quantity: number | null; items?: PurchaseItem[] | null };
}
export interface PurchaseItem {
  description: string;
  quantity: string;
  unit_price: string;
}

// Round each line to cents, using integer thousandths for the quantity.
export function itemCents(item: PurchaseItem) {
  const quantity = Number(item.quantity);
  const price = Number(item.unit_price);
  if (!(quantity > 0 && quantity <= 999999999.999 && price >= 0 && price <= 999999999.99)) return 0;
  return Number((BigInt(Math.round(quantity * 1000)) * BigInt(Math.round(price * 100)) + 500n) / 1000n);
}
export interface Attachment {
  name: string;
  path: string;
  kind: string;
}
export interface Fiscal {
  invoice: string;
  issued: string;
  amount: number;
  due: string;
  boleto_received: boolean;
  sent_finance: boolean;
}
export interface HistoryEntry {
  id: number;
  actor_name: string;
  status: string;
  description: string;
  created_at: string;
}
export interface Notice {
  read_at: string | null;
  id: number;
  request_id: string;
  message: string;
  created_at: string;
}
export const listFields =
  "*,request_items(description,quantity,items),pending_orders(pc)";
export async function loadRequests() {
  const rows: RequestRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db
      .from("purchase_requests")
      .select(listFields)
      .order("number", { ascending: false })
      .range(offset, offset + 499);
    if (error) throw error;
    rows.push(
      ...data.map(
        (r) =>
          ({ ...r, pc: r.pc ?? r.pending_orders?.pc ?? null }) as RequestRow,
      ),
    );
    if (data.length < 500) return rows;
  }
}
export async function openFile(path: string) {
  const win = window.open("about:blank", "_blank");
  if (win) win.opener = null;
  try {
    const { data, error } = await db.storage
      .from("compras")
      .createSignedUrl(path, 90);
    if (error) throw error;
    if (win) win.location.replace(data.signedUrl);
    else window.location.assign(data.signedUrl);
  } catch (e) {
    win?.close();
    throw e;
  }
}
export async function upload(files: File[], uid: string, id: string) {
  const result = [];
  for (const file of files) {
    const ext: Record<string, string> = {
      "application/pdf": "pdf",
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
    };
    if (!ext[file.type] || file.size > 10485760 || !file.size)
      throw new Error("Use PDF, JPG, PNG ou WebP de até 10 MB.");
    const path = [uid, id, crypto.randomUUID() + "." + ext[file.type]].join(
      "/",
    );
    const { error } = await db.storage
      .from("compras")
      .upload(path, file, { contentType: file.type, cacheControl: "0" });
    if (error) throw error;
    result.push({ path, name: file.name });
  }
  return result;
}
export async function prepareFile(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const head = String.fromCharCode(...bytes);
  const pdf = file.type === "application/pdf" && head.startsWith("%PDF-");
  const img =
    (file.type === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216) ||
    (file.type === "image/png" && head.startsWith("\x89PNG\r\n\x1a\n")) ||
    (file.type === "image/webp" &&
      head.startsWith("RIFF") &&
      head.slice(8) === "WEBP");
  if (!pdf && !img)
    throw new Error("Formato inválido. Escolha PDF, JPG, PNG ou WebP.");
  if (img && file.size > 1800000) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 2600 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Falha ao processar imagem.");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.9),
      );
      if (blob && blob.size < file.size)
        file = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
          type: "image/jpeg",
        });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (file.size > 10485760) throw new Error("O limite por anexo é 10 MB.");
  return file;
}
