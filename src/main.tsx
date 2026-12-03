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

function Brand() {
  return (
    <div className="brand">
      <img
        src={companyLogo}
        alt="Transjap Terraplenagem e Construções"
        width={731}
        height={206}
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
  const seq = useRef(0),
    user = people.find((p) => p.id === uid),
    row = rows.find((r) => r.id === selected);
  const refresh = useCallback(async () => {
    const token = ++seq.current;
    try {
      const [p, requests, n] = await Promise.all([
        db.from("profiles").select("*").order("name"),
        loadRequests(),
        db
          .from("notifications")
          .select("*")
          .order("id", { ascending: false })
          .limit(50),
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
    void refresh();
    const interval = setInterval(() => {
      if (navigator.onLine && !document.hidden) void refresh();
    }, 60000);
    const reconnect = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void refresh();
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    return () => {
      seq.current++;
      clearInterval(interval);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
    };
  }, [refresh]);
  function navigate(next: string) {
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
  return (
    <>
      <header className="top">
        <div className="shell">
          <Brand />
          <div className="account">
            <span>{user?.name}</span>
            <button
              aria-label="Notificações"
              onClick={() => navigate("notices")}
            >
              <Bell />
            </button>
            <button
              aria-label="Sair"
              onClick={() =>
                db.auth.signOut({ scope: "local" }).then(({ error }) => {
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
                {!notices.length && <p>Nenhuma notificação.</p>}
                {notices.map((n) => (
                  <button
                    className="notice"
                    key={n.id}
                    onClick={() => open(n.request_id)}
                  >
                    <b>{n.message}</b>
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
if (import.meta.env.PROD && "serviceWorker" in navigator)
  window.addEventListener(
    "load",
    () => void navigator.serviceWorker.register("/sw.js").catch(() => {}),
  );
