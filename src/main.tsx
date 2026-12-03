import React, { useState, useEffect, useCallback, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Bell,
  House,
  Plus,
  ClipboardList,
  LogOut,
  RefreshCw,
  ChevronLeft,
} from "lucide-react";
import {
  db,
  configured,
  loadRequests,
  message,
  timestamp,
  type Notice,
  type RequestRow,
  type Profile,
} from "./data";
import { RequestForm } from "./Form";
import { Detail } from "./Detail";
import { Dashboard } from "./Dashboard";
import companyLogo from "./transjap.webp";
import "./style.css";
import { enablePush, disconnectPush, pushAvailability } from "./push";

function Brand() {
  return (
    <div className="brand">
      <img
        src={companyLogo}
        alt="Transjap Terraplenagem e Construções"
        width={732}
        height={211}
      />
      <small>Compras</small>
    </div>
  );
}

function Login() {
  const [error, fail] = useState(""),
    [busy, wait] = useState(false);
  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const loginName = String(data.get("login")).trim().toLowerCase();
    wait(true);
    fail("");
    try {
      const { error } = await db.auth.signInWithPassword({
        email: loginName.includes("@") ? loginName : loginName + "@transjap.invalid",
        password: String(data.get("password")),
      });
      if (error)
        fail(
          error.status === 400
            ? "Usuário ou senha incorretos."
            : "Falha ao entrar. Verifique sua conexão.",
        );
    } catch {
      fail("Falha de conexão. Tente novamente.");
    } finally {
      wait(false);
    }
  }
  return (
    <main className="login">
      <Brand />
      <form className="sheet fields" onSubmit={login}>
        <h1>Entrar</h1>
        <label>
          Usuário ou e-mail
          <input name="login" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
        </label>
        <label>
          Senha
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        {!configured && (
          <p role="alert">
            O acesso depende da configuração do Supabase pelo administrador.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy || !configured}>
          {busy ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
function Workspace({ uid }: { uid: string }) {
  const [people, setPeople] = useState<Profile[]>(() => {
      try {
        const cached = JSON.parse(
          localStorage.getItem("transjap:perfil:" + uid) ?? "null",
        );
        return !navigator.onLine &&
          cached?.id === uid &&
          cached.role === "supervisor"
          ? [cached]
          : [];
      } catch {
        return [];
      }
    }),
    [rows, setRows] = useState<RequestRow[]>([]),
    [notices, setNotices] = useState<Notice[]>([]);
  const [page, go] = useState("home"),
    [selected, select] = useState(""),
    [receipt, received] = useState(false);
  const [error, fail] = useState(""),
    [loading, wait] = useState(true),
    [online, setOnline] = useState(navigator.onLine);
  const [live, setLive] = useState(false);
  const [pushState, setPushState] = useState<"idle" | "activating" | "active">("idle");
  const [pushError, setPushError] = useState("");
  const [unread, setUnread] = useState(0);
  const seq = useRef(0),
    user = people.find((p) => p.id === uid),
    row = rows.find((r) => r.id === selected);
  const refresh = useCallback(async () => {
    const token = ++seq.current;
    try {
      const [p, requests, n, unseen] = await Promise.all([
        db.from("profiles").select("*").order("name"),
        loadRequests(),
        db
          .from("notifications")
          .select("*")
          .order("id", { ascending: false })
          .limit(50),
        db.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
      ]);
      if (token !== seq.current) return;
      if (p.error || n.error) throw p.error || n.error;
      if (!p.data?.some((x) => x.id === uid))
        throw new Error("Perfil ainda não liberado. Contate o administrativo.");
      const own = p.data.find((x) => x.id === uid);
      try {
        localStorage.setItem("transjap:perfil:" + uid, JSON.stringify(own));
      } catch {
        /* Armazenamento indisponível. */
      }
      setUnread(unseen.count ?? 0);
      setPeople(p.data);
      setRows(requests);
      setNotices(n.data ?? []);
      fail("");
    } catch (e) {
      if (token === seq.current) fail(message(e));
    } finally {
      if (token === seq.current) wait(false);
    }
  }, [uid]);
  useEffect(() => {
    let active = true;
    let debounce: ReturnType<typeof setTimeout>;
    const sync = () => {
      if (document.hidden || !navigator.onLine) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => { if (active) void refresh(); }, 120);
    };
    const channel = db.channel("workspace-" + uid);
    for (const table of ["purchase_requests", "pending_orders", "request_history", "request_attachments", "notifications", "fiscal_documents"]) {
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table }, sync);
      channel.on("postgres_changes", { event: "UPDATE", schema: "public", table }, sync);
    }
    channel.on("system", {}, event => {
      if (!active || event.extension !== "postgres_changes") return;
      setLive(event.status === "ok");
      if (event.status === "ok") sync();
    });
    channel.subscribe(status => {
      if (!active) return;
      if (status !== "SUBSCRIBED") setLive(false);
      if (status === "SUBSCRIBED") sync();
    });
    const onConnection = () => { setOnline(navigator.onLine); sync(); };
    const deepLink = () => {
      const match = /^#request=([a-f0-9-]{36})(?:&notice=(-?\d+))?$/i.exec(location.hash);
      if (match) {
        select(match[1]); go("detail"); received(false); sync();
        if (match[2] && !match[2].startsWith("-")) {
          void db.rpc("read_notice", { notice_id: match[2] }).then(() => sync());
        }
      }
    };
    deepLink();
    void refresh();
    const interval = setInterval(sync, 30000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("hashchange", deepLink);
    window.addEventListener("online", onConnection);
    window.addEventListener("offline", onConnection);
    return () => {
      active = false;
      seq.current++;
      clearTimeout(debounce);
      clearInterval(interval);
      void db.removeChannel(channel);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("hashchange", deepLink);
      window.removeEventListener("online", onConnection);
      window.removeEventListener("offline", onConnection);
    };
  }, [refresh, uid]);
  function navigate(next: string) {
    if (location.hash) history.replaceState(null, "", location.pathname);
    received(false);
    go(next);
    window.scrollTo(0, 0);
  }
  function open(id: string) {
    select(id);
    navigate("detail");
  }
  function sent(id: string) {
    select(id);
    go("detail");
    received(true);
    void refresh();
    window.scrollTo(0, 0);
  }
  async function activateNotifications() {
    setPushError("");
    setPushState("activating");
    try {
      await enablePush();
      setPushState("active");
    } catch (e) {
      setPushError(message(e));
      setPushState("idle");
    }
  }
  const pushUnavailable = page === "notices" ? pushAvailability() : "";
  return (
    <>
      <header className="top">
        <div className="shell">
          <Brand />
          <div className="account">
            <span>{user?.name}</span>
            <button
              aria-label={unread ? "Notificações, " + unread + " não lidas" : "Notificações"}
              onClick={() => navigate("notices")}
            >
              <Bell />{unread > 0 && <sup>{unread}</sup>}
            </button>
            <button
              aria-label="Sair"
              onClick={() =>
                disconnectPush().catch(() => {}).then(() => db.auth.signOut({ scope: "local" })).then(({ error }) => {
                  if (error) fail(message(error));
                })
              }
            >
              <LogOut />
            </button>
          </div>
        </div>
      </header>
      <main className="shell content">
        <small className="sync-status">{online ? (live ? "Em tempo real" : "Sincronização periódica") : "Offline"}</small>
        {!online && (
          <p role="status" className="urgent">
            Sem conexão. Os rascunhos ficam salvos neste dispositivo.
          </p>
        )}
        {error && (
          <div role="alert">
            {error}{" "}
            <button onClick={refresh}>
              <RefreshCw size={16} /> Tentar novamente
            </button>
          </div>
        )}
        {loading && <p>Carregando requisições…</p>}
        {user && (
          <>
            {!["home", "list"].includes(page) && (
              <button className="back" onClick={() => navigate("home")}>
                <ChevronLeft size={18} /> Início
              </button>
            )}
            {(page === "home" || page === "list") && (
              <Dashboard
                key={page}
                rows={rows}
                user={user}
                people={people}
                home={page === "home"}
                open={(r) => open(r.id)}
                create={() => navigate("new")}
              />
            )}
            {(page === "new" || (page === "edit" && row)) && (
              <RequestForm
                key={page + (page === "edit" ? row?.id : "")}
                user={user}
                people={people}
                edit={page === "edit" ? row : undefined}
                onSent={sent}
              />
            )}
            {page === "detail" &&
              (row ? (
                <Detail
                  key={row.id}
                  user={user}
                  r={row}
                  owner={
                    people.find((p) => p.id === row.supervisor)?.name ??
                    user.name
                  }
                  refresh={refresh}
                  correct={() => navigate("edit")}
                  receipt={receipt}
                />
              ) : (
                <p>
                  {receipt
                    ? "Envio confirmado. Carregando requisição…"
                    : "Carregando detalhes…"}
                </p>
              ))}
            {page === "notices" && (
              <section className="sheet">
                <h1>Notificações</h1>
                {pushUnavailable ? (
                  <p>{pushUnavailable}</p>
                ) : (
                  <>
                    <p>Ative os avisos neste aparelho para receber atualizações mesmo com o app fechado.</p>
                    <button
                      className="primary"
                      disabled={pushState === "activating"}
                      onClick={activateNotifications}
                    >
                      {pushState === "activating" ? "Ativando…" : "Ativar notificações"}
                    </button>
                    {pushState === "active" && <p role="status">Notificações ativadas neste dispositivo.</p>}
                    {pushError && <p role="alert">{pushError}</p>}
                  </>
                )}
                {!notices.length && <p>Nenhuma notificação.</p>}
                {notices.map((n) => (
                  <button
                    className="notice"
                    key={n.id}
                    onClick={() => { open(n.request_id); void db.rpc("read_notice", { notice_id: n.id }).then(({ error }) => { if (error) fail(message(error)); else void refresh(); }); }}
                  >
                    <b>{!n.read_at && "● "}{n.message}</b>
                    <small>{timestamp(n.created_at)}</small>
                  </button>
                ))}
              </section>
            )}
          </>
        )}
      </main>
      {user && (
        <nav aria-label="Navegação principal">
          {(user.role === "supervisor"
            ? [
                [House, "Início", "home"],
                [Plus, "Nova requisição", "new"],
                [ClipboardList, "Minhas compras", "list"],
              ]
            : [
                [House, "Painel", "home"],
                [Plus, "Sem autorização", "new"],
                [Bell, "Notificações", "notices"],
              ]
          ).map(([Icon, label, target]) => {
            const I = Icon as typeof House;
            return (
              <button
                key={String(target)}
                aria-current={page === target ? "page" : undefined}
                onClick={() => navigate(String(target))}
              >
                <I size={20} />
                {String(label)}
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
}
function App() {
  const [uid, session] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const { data } = db.auth.onAuthStateChange((_event, s) =>
      session(s?.user.id ?? null),
    );
    return () => data.subscription.unsubscribe();
  }, []);
  return uid === undefined ? (
    <main>Carregando…</main>
  ) : uid ? (
    <Workspace key={uid} uid={uid} />
  ) : (
    <Login />
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => null);
    if (!registration) return;
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && navigator.onLine) void registration.update().catch(() => {});
    });
  });
}
