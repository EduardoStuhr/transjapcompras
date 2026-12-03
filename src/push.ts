import { db } from "./data";

export function pushAvailability() {
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone;
  if (appleMobile && !standalone) {
    return "No iPhone ou iPad, abra o site no Safari, toque em Compartilhar → Adicionar à Tela de Início e depois abra o app pelo ícone criado.";
  }
  if (!window.isSecureContext) {
    return "Abra o endereço HTTPS do Transjap Compras para ativar os avisos.";
  }
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    return "Este navegador não oferece notificações para o app. Abra o Transjap Compras no navegador principal do aparelho.";
  }
  return "";
}

async function activeRegistration() {
  const registration = await navigator.serviceWorker.getRegistration();
  if (registration?.active) return registration;
  const unavailable = "O app ainda não está pronto para receber avisos. Recarregue a página e tente de novo.";
  if (!registration?.installing && !registration?.waiting) throw new Error(unavailable);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(unavailable)), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function enablePush() {
  const unavailable = pushAvailability();
  if (unavailable) throw new Error(unavailable);
  if (!navigator.onLine) throw new Error("Conecte-se à internet para ativar as notificações.");
  // O pedido precisa começar no toque, antes de consultar o navegador ou o servidor.
  const permission = Notification.permission === "default"
    ? await Notification.requestPermission()
    : Notification.permission;
  if (permission === "denied") {
    throw new Error("Notificações bloqueadas neste aparelho. Permita os avisos do Transjap Compras nas configurações do site ou do sistema e tente de novo.");
  }
  if (permission !== "granted") {
    throw new Error("Permissão ainda pendente. Toque em Ativar notificações e escolha Permitir no navegador.");
  }
  const registration = await activeRegistration();
  let sub = await registration.pushManager.getSubscription();
  if (sub) {
    const { data, error } = await db.from("push_devices").select("id").eq("endpoint", sub.endpoint).maybeSingle();
    if (error) throw error;
    if (data) return;
    await sub.unsubscribe();
  }
  const { data: key, error } = await db.rpc("push_public_key");
  if (error || !key) {
    throw new Error("O serviço de notificações está indisponível. Avise o administrativo se o problema continuar.");
  }
  sub = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(atob(key.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0)),
  });
  const saved = await db.from("push_devices").insert({ endpoint: sub.endpoint, keys: sub.toJSON().keys });
  if (saved.error) { await sub.unsubscribe(); throw saved.error; }
}
export async function disconnectPush() {
  const registration = await navigator.serviceWorker?.getRegistration();
  const sub = await registration?.pushManager?.getSubscription();
  if (!sub) return;
  await sub.unsubscribe();
  await db.from("push_devices").delete().eq("endpoint", sub.endpoint);
}
