import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ArrowRight, LockKeyhole } from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import { api, date, type Session } from "./shared/api";
import { DriverReport } from "./driver/DriverReport";
import { ShopReply } from "./shop/ShopReply";
import { Board } from "./owner/Board";
import { Brand } from "./shared/Brand";
import { ticketLink, useRoute } from "./navigation";

function App() {
  const route = useRoute();
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const driver = route.page === "report";
  const external = driver || route.page === "quote";

  async function login(password: string) {
    setPending(true);
    try {
      await api("session", { password });
      setSession(await api<Session>("session"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign in.");
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    let current = true;
    api<Session>("session")
      .then((s) => {
        if (!current) return;
        if (!external && !s.active && !s.protected) void login("");
        else setSession(s);
      })
      .catch(() => {
        if (current) setError("Unable to connect. Refresh the page to retry.");
      });
    return () => {
      current = false;
    };
  }, [external]);

  useEffect(() => {
    if (external || !session?.active)
      document.title =
        (driver ? "Driver · Van 07" : external ? "Shop quote" : "Owner sign in") +
        " · Bayline";
    window.scrollTo(0, 0);
  }, [route.hash, external, driver, session?.active]);

  if (session?.active && !external)
    return <Board session={session} route={route} />;
  const back =
    route.page === "quote" && route.id ? ticketLink(route.id) : "#dispatch";
  const [id, index, token] = route.hash.slice(1).split("/").slice(1);

  return (
    <>
      <header className={driver ? "driverHeader" : undefined}>
        <div className="wrap top publicTop">
          <Brand />
          {driver && <span className="roleLabel">Driver</span>}
          {route.page === "quote" && session?.active && (
            <a className="back" href={back}>
              <ArrowLeft />
              Back to ticket
            </a>
          )}
        </div>
      </header>
      <main className={driver ? "public driverForm" : "public"}>
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        {session && (
          <>
            {driver ? (
              <DriverReport key={route.hash} token={id} />
            ) : route.page === "quote" ? (
              <ShopReply
                key={route.hash}
                params={[id, index, token]}
                zone={session.zone}
                owner={session.active}
              />
            ) : (
              <form
                className="card stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void login(
                    String(new FormData(e.currentTarget).get("password")),
                  );
                }}
              >
                <span className="publicIcon">
                  <LockKeyhole />
                </span>
                <div>
                  <h1>Owner sign in</h1>
                  <p className="dim">
                    Review requests, quotes and bookings for your fleet.
                  </p>
                </div>
                <label>
                  Password
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <button className="primary" disabled={pending}>
                  {pending ? "Signing in…" : "Open dispatch board"}{" "}
                  <ArrowRight />
                </button>
              </form>
            )}
            <p className="dim">
              {session.mode === "demo" ? "Demo · " : ""}
              {date(session.now, session.zone, "full")} ·{" "}
              {session.zone.replace("_", " ")}
            </p>
          </>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
