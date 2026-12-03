import { db } from "./data";

export async function enablePush() {
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window))
    throw new Error("No iPhone, abra o aplicativo pela Tela de Início para ativar notificações.");
  if (await Notification.requestPermission() !== "granted")
    throw new Error("Permita as notificações nas configurações deste dispositivo.");
  const registration = await navigator.serviceWorker.ready;
  let sub = await registration.pushManager.getSubscription();
  if (sub) {
    const { data, error } = await db.from("push_devices").select("id").eq("endpoint", sub.endpoint).maybeSingle();
    if (error) throw error;
    if (data) return;
    await sub.unsubscribe();
  }
  const { data: key, error } = await db.rpc("push_public_key");
  if (error || !key) throw new Error("Configuração de notificações indisponível.");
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
