import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlarmClockCheck,
  ArrowRight,
  CalendarClock,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  ClipboardList,
  Copy,
  LayoutDashboard,
  LogOut,
  QrCode,
  Search,
  ShieldAlert,
  Truck,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  api,
  date,
  status,
  type BoardData,
  type Mutate,
  type Session,
  type Ticket,
} from "../shared/api";
import { Brand } from "../shared/Brand";
import { OwnerClarification } from "./OwnerClarification";
import { DriverLink, IncomingReport } from "./DriverHandoff";
import { RepairPlan } from "./RepairPlan";
import { Requests } from "./Requests";
import {
  actionFor,
  nextTab,
  tabs,
  ticketLink,
  type Tab,
  type Route,
} from "../navigation";

const tabNames = {
  report: "Report",
  requests: "Shop requests",
  plan: "Repair plan",
  history: "History",
};

function ActivityLog({
  items,
  zone,
  links = false,
}: {
  items: Ticket[];
  zone: string;
  links?: boolean;
}) {
  const history = items
    .flatMap((t) =>
      t.history.map((event) => ({ ...event, vehicle: t.vehicle, id: t.id })),
    )
    .sort((a, b) => b.time.localeCompare(a.time));
  return (
    <div className="history">
      {history.length === 0 && <p>No activity yet.</p>}
      {history.map((event, i) => (
        <div className="log" key={i}>
          <span className="dot" />
          <div>
            <strong>{event.actor}</strong>
            {links && (
              <>
                {" "}
                ·{" "}
                <a href={ticketLink(event.id)}>
                  {event.vehicle} · #{event.id}
                </a>
              </>
            )}
            <p>{event.text}</p>
          </div>
          <small>{date(event.time, zone, "full")}</small>
        </div>
      ))}
    </div>
  );
}

function Approvals({ tickets, zone }: { tickets: Ticket[]; zone: string }) {
  return (
    <section className="card decisions">
      {!tickets.length && (
        <div className="empty">
          <CheckCheck />
          <h2>You're all caught up</h2>
          <p>Tickets waiting for a shop reply stay on the dispatch board.</p>
          <a href="#dispatch">Back to dispatch</a>
        </div>
      )}
      {tickets.map((t) => (
        <a className="decision" key={t.id} href={ticketLink(t.id, nextTab(t))}>
          <span className="vehicleIcon">
            <Truck />
          </span>
          <div>
            <h3>
              {t.vehicle} <small>#{t.id}</small>
            </h3>
            <p>{t.summary}</p>
          </div>
          <div className="decisionDue">
            <small>{t.booking ? "Booking" : "Decision due"}</small>
            <strong>
              {t.booking ? status(t) : date(t.deadline, zone, "full")}
            </strong>
          </div>
          <span className="row">
            {actionFor(t)} <ArrowRight />
          </span>
        </a>
      ))}
    </section>
  );
}

function DriverCode({ url, close }: { url: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className="card modal"
      ref={ref}
      onClose={close}
      aria-labelledby="qr-title"
    >
      <div className="stack">
        <div className="between">
          <h2 id="qr-title">Van 07 · Driver form</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        <QRCodeSVG value={url} size={180} marginSize={2} />
        <p>
          {["127.0.0.1", "localhost"].includes(new URL(url).hostname)
            ? "This private link works on this computer only. Open the driver form in a separate tab to test it."
            : "Drivers can scan this private code to report an issue with Van 07."}
        </p>
        <div className="row">
          <DriverLink url={url} onClick={close} />
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                setCopied("Copied");
              } catch {
                setCopied("Copy failed");
              }
            }}
          >
            <Copy />
            {copied || "Copy link"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function ReportDetail({ t }: { t: Ticket }) {
  const target = nextTab(t);
  return (
    <div className="stack">
      <div>
        <span className="eyebrow">Driver report</span>
        <p className="original">{t.report}</p>
      </div>
      <div className="warning alert">
        <ShieldAlert />
        <div>
          <b>{t.hold}</b>
          <p>
            Booking a repair keeps the vehicle on hold until a separate safety
            review.
          </p>
        </div>
      </div>
      <a className="button primary alignEnd" href={ticketLink(t.id, target)}>
        {target === "requests" ? "View shop requests" : "View repair plan"}{" "}
        <ArrowRight />
      </a>
    </div>
  );
}

function TicketDetail({
  t,
  tab,
  session,
  mutate,
  busy,
}: {
  t: Ticket;
  tab: Tab;
  session: Session;
  mutate: Mutate;
  busy: boolean;
}) {
  const { zone, mode } = session;
  const requests = ticketLink(t.id, "requests");
  return (
    <section className="card detail" aria-label={t.vehicle + " ticket"}>
      <div className="vehicle between">
        <div className="row">
          <span className="vehicleIcon">
            <Truck />
          </span>
          <div>
            <div className="row">
              <h2>{t.vehicle}</h2>
              <span className="badge red">
                <ShieldAlert />
                On hold
              </span>
            </div>
            <small>
              {t.driver} · #{t.id} · {date(t.opened, zone, "full")}
            </small>
          </div>
        </div>
        {!t.booking && (
          <div className="due">
            <small>Decision due</small>
            <strong>{date(t.deadline, zone, "full")}</strong>
          </div>
        )}
      </div>
      <OwnerClarification ticket={t} />
      {(t.review || !!t.alerts.length) && (
        <div className="warning alert">
          <CircleAlert />
          <div>
            {t.review && (
              <p>
                Schedule changed after approval. Review the assignment manually.
              </p>
            )}
            {t.alerts.map((a, i) => (
              <p key={i}>{a}</p>
            ))}
          </div>
        </div>
      )}
      <nav className="tabs" aria-label="Ticket sections">
        {tabs.map((name) => (
          <a
            key={name}
            href={ticketLink(t.id, name)}
            aria-current={tab === name ? "page" : undefined}
          >
            {tabNames[name]}
            {name === "requests" && (
              <span className="count" title="Quotes received">
                {t.plan.options.length}/{t.shops.length}
              </span>
            )}
          </a>
        ))}
      </nav>
      <div className="content">
        {tab === "report" && <ReportDetail t={t} />}
        <div hidden={tab !== "requests"}>
          <Requests {...{ t, zone, mutate, busy, mode }} />
        </div>
        {tab === "plan" && (
          <RepairPlan
            {...{ t, zone, mutate, busy, mode }}
            requests={requests}
          />
        )}
        {tab === "history" && <ActivityLog items={[t]} zone={zone} />}
      </div>
    </section>
  );
}

type Props = { session: Session; route: Route };

export function Board({ session, route }: Props) {
  const [data, setData] = useState<BoardData>();
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showQR, setQR] = useState(false);
  const seq = useRef(0);
  const { zone, mode } = session;
  const items = data?.tickets ?? [];
  const area =
    route.page === "activity" || route.page === "approvals"
      ? route.page
      : "dispatch";
  const requested = area === "dispatch" ? route.id : undefined;
  const t = requested ? items.find((item) => item.id === requested) : items[0];
  const tab = route.tab ?? (t && nextTab(t));
  const pending = items
    .filter(actionFor)
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
  const title = {
    dispatch: "Dispatch board",
    activity: "Activity log",
    approvals: "Approvals",
  }[area];

  async function refresh() {
    const id = ++seq.current;
    try {
      const fresh = await api<BoardData>("owner/board");
      if (seq.current === id) {
        setData(fresh);
        setOffline(false);
      }
    } catch (e) {
      if (String(e).includes("Sign in")) location.reload();
      else setOffline(true);
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  useEffect(() => {
    if (area === "dispatch" && t && tab && (!route.id || !route.tab)) {
      // Pin the initial choice so polling cannot replace a ticket while the owner edits it.
      location.replace(ticketLink(t.id, tab));
    }
  }, [area, t?.id, tab, route.id, route.tab]);
  useEffect(() => {
    document.title =
      "Owner · " +
      (area === "dispatch" && t && tab
        ? t.vehicle + " · " + tabNames[tab]
        : title) + " · Bayline";
    setError("");
    setQR(false);
  }, [title, t?.id, tab, area]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  const mutate: Mutate = async (path, body, message) => {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ count: number } | null>("owner/" + path, body);
      await refresh();
      setNotice(result ? result.count + " new reminders" : message);
      return true;
    } catch (e) {
      setError(String(e).replace("Error: ", ""));
      await refresh();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const visible = items.filter((t) =>
    [t.vehicle, t.summary, t.report, t.driver, t.id]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase().trim()),
  );
  const overdue = items.filter((t) => t.alerts.length).length;
  const open = items.filter((t) => t.booking?.state !== "sent").length;
  return (
    <>
      <header>
        <div className="wrap top">
          <a href="#dispatch" aria-label="Bayline home">
            <Brand />
          </a>
          <nav aria-label="Main">
            <a
              href="#dispatch"
              aria-current={area === "dispatch" ? "page" : undefined}
            >
              <LayoutDashboard />
              Dispatch
            </a>
            <a
              href="#approvals"
              aria-current={area === "approvals" ? "page" : undefined}
            >
              <ClipboardCheck />
              Approvals
              {pending.length > 0 && (
                <span className="count">{pending.length}</span>
              )}
            </a>
            <a
              href="#activity"
              aria-current={area === "activity" ? "page" : undefined}
            >
              <Activity />
              Activity
            </a>
          </nav>
          <div className="identity">
            <span className="roleLabel">Owner</span>
            <span className={"mode " + mode}>
              <i />
              {mode === "demo" ? "Demo mode" : "Live mode"}
            </span>
            {session.protected && (
              <button
                className="icon"
                aria-label="Sign out"
                title="Sign out"
                onClick={async () => {
                  await api("logout", {});
                  location.reload();
                }}
              >
                <LogOut />
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="wrap">
        <div className="pageHead between">
          <div>
            <h1>{title}</h1>
            <p className="dim">
              {date(data?.now ?? session.now, zone, "full")} ·{" "}
              {zone.split("/").pop()?.replaceAll("_", " ")} time
              {mode === "demo" && " · Simulated email and calendar"}
            </p>
          </div>
          {data && (
            <div className="row">
              <button onClick={() => setQR(true)}>
                <QrCode />
                Driver QR
              </button>
              <DriverLink url={data.report} />
            </div>
          )}
        </div>
        {data && (
          <IncomingReport tickets={items} selected={requested} />
        )}
        {offline && (
          <div role="alert" className="warning between">
            Connection lost. Displayed data may be out of date.
            <button onClick={refresh}>Retry</button>
          </div>
        )}
        {!data ? (
          <p role="status">Loading tickets…</p>
        ) : area === "activity" ? (
          <section className="card">
            <ActivityLog items={items} links zone={zone} />
          </section>
        ) : area === "approvals" ? (
          <Approvals tickets={pending} zone={zone} />
        ) : (
          <div className="layout">
            <aside>
              {items.length > 1 && (
                <label className="ticketPicker">
                  Tickets ({items.length})
                  <select
                    aria-label="Switch ticket"
                    value={t?.id ?? ""}
                    onChange={(event) => {
                      const selected = items.find(
                        (item) => item.id === event.target.value,
                      );
                      if (selected)
                        location.hash = ticketLink(
                          selected.id,
                          nextTab(selected),
                        );
                    }}
                  >
                    {!t && (
                      <option value="" disabled>
                        Select a ticket
                      </option>
                    )}
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.vehicle} · #{item.id} · {status(item)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <section className="card queue">
                <div className="between">
                  <h2>Tickets</h2>
                  <span className="badge">{open} open</span>
                </div>
                <label className="search">
                  <Search />
                  <input
                    placeholder="Search tickets"
                    aria-label="Search tickets"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </label>
                {!visible.length && (
                  <p className="dim">
                    {items.length ? "No matching tickets" : "No tickets yet"}
                  </p>
                )}
                <div className="ticketList">
                  {visible.map((item) => (
                    <a
                      className="ticket"
                      key={item.id}
                      href={ticketLink(item.id, nextTab(item))}
                      aria-current={item.id === t?.id ? "true" : undefined}
                    >
                      <div className="between">
                        <strong>
                          <Truck />
                          {item.vehicle}
                        </strong>
                        <ChevronRight />
                      </div>
                      <p>{item.summary}</p>
                      <div className="between">
                        <span
                          className={
                            "badge " +
                            (item.alerts.length || item.review
                              ? "amber"
                              : "teal")
                          }
                        >
                          {status(item)}
                        </span>
                        <small>#{item.id}</small>
                      </div>
                    </a>
                  ))}
                </div>
              </section>
              <section className="card watch">
                <h3>
                  <CalendarClock />
                  Deadline watch
                </h3>
                <p>
                  {overdue
                    ? overdue +
                      (overdue === 1 ? " ticket needs" : " tickets need") +
                      " attention"
                    : "No overdue decisions"}
                </p>
                <small>
                  Checks every minute. Follow up after 24 hours without a reply.
                </small>
                <button
                  disabled={busy || offline}
                  onClick={() => mutate("check", {}, "")}
                >
                  <AlarmClockCheck />
                  Run check
                </button>
              </section>
            </aside>
            {t && tab ? (
              <TicketDetail
                key={t.id}
                {...{ t, tab, session, mutate }}
                busy={busy || offline}
              />
            ) : (
              <section className="card empty">
                <ClipboardList />
                <h2>
                  {requested
                    ? "Ticket unavailable"
                    : "Ready for your first report"}
                </h2>
                {requested ? (
                  <a href="#dispatch">Back to dispatch</a>
                ) : (
                  <DriverLink url={data.report} />
                )}
              </section>
            )}
          </div>
        )}
      </main>
      {showQR && data && (
        <DriverCode url={data.report} close={() => setQR(false)} />
      )}
      {(notice || error) && (
        <div className={"toast " + (error ? "error" : "")} role="status">
          {error || notice}
          <button
            aria-label="Dismiss"
            onClick={() => {
              setError("");
              setNotice("");
            }}
          >
            <X />
          </button>
        </div>
      )}
    </>
  );
}
