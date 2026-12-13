import { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardPaste,
  Clock3,
  Mail,
  MailCheck,
  Send,
  Store,
} from "lucide-react";
import {
  api,
  date,
  money,
  type Mutate,
  type Quote,
  type Session,
  type Shop,
  type Ticket,
} from "./api";
import { QuoteFields, readQuote } from "./Public";
import { ticketLink } from "./navigation";
import { Discovery, RemoveShop, ShopDistance, Transport } from "./Nearby";
import { MailPreview } from "./MailPreview";

export type Panel = {
  t: Ticket;
  zone: string;
  mutate: Mutate;
  busy: boolean;
  mode: Session["mode"];
};

export function Resolve({ t, mutate, busy, index }: Panel & { index: number | 'booking' }) {
  return (
    <div className="warning stack">
      <p>Delivery unknown. Check Sent mail before choosing an outcome.</p>
      <div className="row">
        {[true, false].map((sent) => (
          <button
            key={String(sent)}
            disabled={busy}
            onClick={() =>
              mutate(
                t.id + "/reconcile/" + index,
                { sent },
                "Recorded delivery check",
              )
            }
          >
            {sent ? "Found in Sent" : "Confirmed unsent"}
          </button>
        ))}
      </div>
    </div>
  );
}

function Paste({
  t,
  zone,
  busy,
  mutate,
  index,
  close,
}: Panel & { index: number; close: () => void }) {
  const [raw, setRaw] = useState("");
  const [fields, setFields] = useState<Partial<Quote> | null>();
  const [loading, setLoading] = useState(false);
  const [version] = useState(t.version);
  return (
    <form
      className="stack inset"
      onSubmit={async (e) => {
        e.preventDefault();
        const quote = readQuote(new FormData(e.currentTarget));
        if (
          await mutate(
            t.id + "/reply/" + index,
            { raw, version, quote },
            "Quote saved",
          )
        )
          close();
      }}
    >
      <label>
        Original shop reply
        <textarea
          required
          minLength={3}
          maxLength={3000}
          rows={4}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setFields(undefined);
          }}
          disabled={loading}
        />
      </label>
      <button
        type="button"
        disabled={loading || raw.trim().length < 3}
        onClick={async () => {
          setLoading(true);
          try {
            setFields(await api<Quote | null>("owner/extract", { raw }));
          } catch {
            setFields(null);
          } finally {
            setLoading(false);
          }
        }}
      >
        {loading ? "Reading reply…" : "Review quote details"}
      </button>
      {fields !== undefined && (
        <>
          <small>
            {fields
              ? "Check each extracted field against the original reply."
              : "Automatic extraction unavailable. Enter the details from the reply."}
          </small>
          <QuoteFields initial={fields ?? {}} zone={zone} local />
          <button className="primary" disabled={busy || version !== t.version}>
            {version === t.version
              ? "Confirm and save quote"
              : "Ticket changed. Reopen this form."}
          </button>
        </>
      )}
      <button type="button" onClick={close}>
        Cancel
      </button>
    </form>
  );
}

function RequestGuide({ t }: { t: Ticket }) {
  if (!t.shops.length) return <div className="guide"><h2>Add a repair shop</h2><p>Find a nearby shop or add one manually to prepare a quote request.</p></div>;
  const sent = t.shops.filter((s) => s.sent).length;
  const replies = t.plan.options.length;
  const issue = t.shops.some((s) => ["failed", "uncertain"].includes(s.state));
  const drafts = t.shops.some((s) => s.state === "draft");
  const stage = t.booking?.event_id
    ? 4
    : t.booking || replies
      ? 3
      : sent === t.shops.length
        ? 2
        : 1;
  const heading = t.booking
    ? "Requests closed"
    : issue
      ? "Check email delivery"
      : replies
        ? replies === 1
          ? "One quote received"
          : "Compare your quotes"
        : drafts
          ? sent
            ? "Review unsent requests"
            : "Review shop requests"
          : "Waiting for quotes";
  const copy = t.booking
    ? "The booking locked the shop forms. View the repair plan for confirmation details."
    : issue
      ? "Check the request below before sending another email."
      : replies
        ? "Compare price and pickup time with the next job. Booking requires your approval."
        : drafts
          ? "Check each email before sending. Each shop receives a private link to submit a quote."
          : "Shops can use their link to reply. For an email or text response, choose Paste reply below.";
  return (
    <div className="guide">
      <div className="between">
        <div>
          <h2>{heading}</h2>
          <p>{copy}</p>
        </div>
        {(replies > 0 || t.booking) && (
          <a className="button primary" href={ticketLink(t.id, "plan")}>
            View repair plan <ArrowRight />
          </a>
        )}
      </div>
      <ol className="progress" aria-label="Repair progress">
        {[
          "Reported",
          sent + "/" + t.shops.length + " sent",
          replies + "/" + t.shops.length + " quotes",
          t.booking?.event_id ? "Booked" : "Booking",
        ].map((label, i) => {
          return (
            <li
              key={i}
              className={i < stage ? "done" : ""}
              aria-current={i === stage ? "step" : undefined}
            >
              <span>{i < stage ? <Check /> : i + 1}</span>
              {label}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Compose({
  t,
  busy,
  mode,
  mutate,
  shop,
  index,
  close,
  zone,
}: Panel & {
  shop: Shop;
  index: number;
  close: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [recipient, setRecipient] = useState(shop.email);
  const [name, setName] = useState(shop.name);
  const [edited, setEdited] = useState<string>();
  const prompt =
    "\n\nPlease include the drop-off date and time and the earliest pickup date and time (" +
    zone.replace("_", " ") +
    ").";
  const draft =
    shop.state === "draft" && shop.draft && !/pick[ -]?up/i.test(shop.draft)
      ? shop.draft + prompt
      : shop.draft;
  return (
    <form
      className="stack composer"
      onSubmit={async (e) => {
        e.preventDefault();
        if (sending || busy) return;
        const form = new FormData(e.currentTarget);
        setSending(true);
        await mutate(
          t.id + "/request/" + index,
          { ...Object.fromEntries(form), version: t.version },
          "",
        );
        setSending(false);
      }}
    >
      <div className="pair">
        <label>
          Shop name
          <input
            required
            name="name"
            value={name}
            onChange={e => setName(e.target.value)}
            readOnly={!!shop.place}
            minLength={2}
            maxLength={80}
          />
        </label>
        <label>
          Contact email
          <input
            required
            name="email"
            type="email"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
        </label>
      </div>
      <label>
        Request message
        <textarea
          required
          name="draft"
          rows={6}
          minLength={10}
          maxLength={5000}
          value={edited ?? draft}
          onChange={(e) => setEdited(e.target.value)}
        />
      </label>
      {edited !== undefined && t.clarification?.answer && !edited.includes(t.clarification.answer) && (
        <small className="warning">Your edited message omits the driver’s follow-up. Review the detail above before sending.</small>
      )}
      <details className="previewToggle">
        <summary>Preview email</summary>
        <MailPreview id={t.id} name={name} recipient={recipient} body={edited ?? draft} />
      </details>
      <div className="between sendActions">
        <p className="dim">
          {mode === "demo" ? (
            "Simulation only. No email leaves this app."
          ) : (
            <>
              Sends a real email to <b>{recipient}</b>
            </>
          )}
        </p>
        <div className="row">
          <button type="button" disabled={sending} onClick={close}>
            Close
          </button>
          <button disabled={busy || sending} className="primary">
            <Send />
            {sending ? "Sending…" : "Approve & send"}
          </button>
        </div>
      </div>
    </form>
  );
}

const labels: Record<string, string> = {
  draft: "Draft",
  sending: "Sending",
  sent: "Awaiting reply",
  failed: "Failed",
  uncertain: "Check delivery",
};

export function Requests(props: Panel) {
  const { t, zone, busy } = props;
  const [expanded, setExpanded] = useState<number | null>(null);
  const [paste, setPaste] = useState<number | null>(null);
  return (
    <div className="stack requestList">
      <RequestGuide t={t} />
      <Discovery {...props} editing={t.shops.some(s => s.requestId === expanded && s.state === "draft")} />
      <Transport {...props} key={t.version} />
      {t.shops.map((s) => {
        const i = s.requestId;
        const editable = !t.booking && ["draft", "failed"].includes(s.state);
        const label = s.quote
          ? "Quote received"
          : t.booking
            ? "Closed"
            : labels[s.state];
        const style = s.quote
          ? "teal"
          : ["failed", "uncertain"].includes(s.state)
            ? "amber"
            : "";
        return (
          <section className="shop inset" key={i} id={"shop-" + i} tabIndex={-1}>
            <div className="shopHead">
              <span className="shopIcon">
                {s.quote ? <MailCheck /> : <Store />}
              </span>
              <div className="shopInfo">
                <h3>{s.name}</h3>
                <small>{s.email || "Add a shop email"}</small>
                <ShopDistance shop={s} />
              </div>
              <span className={"badge " + style}>{label}</span>
              <RemoveShop {...props} shop={s} />
              {editable && (
                <button
                  className={expanded === i ? "" : "reviewButton"}
                  aria-expanded={expanded === i}
                  aria-controls={"draft-" + i}
                  disabled={busy}
                  onClick={() => setExpanded(expanded === i ? null : i)}
                >
                  {expanded === i ? (
                    <>
                      <ChevronDown />
                      Hide email
                    </>
                  ) : (
                    <>
                      <Mail />
                      Review email
                    </>
                  )}
                </button>
              )}
            </div>
            {s.state === "uncertain" && <Resolve {...props} index={i} />}
            {s.state === "failed" && (
              <p className="warning">
                Couldn’t send. Check the address and account setup, then retry.
              </p>
            )}
            {editable && (
              <div id={"draft-" + i} hidden={expanded !== i}>
                <Compose
                  key={t.id + ":" + i + ":" + (s.place?.id ?? "")}
                  {...props}
                  shop={s}
                  index={i}
                  close={() => setExpanded(null)}
                />
              </div>
            )}
            {s.sent && (
              <details>
                <summary>
                  {props.mode === "demo" ? "Open simulated email" : "View sent request"} · {date(s.sent, zone, "full")}
                </summary>
                <MailPreview id={t.id} name={s.name} recipient={s.email} body={s.draft} link={s.link} />
                <small>{s.message_id}</small>
              </details>
            )}
            {s.quote && (
              <div>
                <strong>
                  {money(s.quote.price)} · {date(s.quote.pickup, zone, "full")}{" "}
                  pickup
                </strong>
                <p>{s.quote.conditions}</p>
                <small>{s.quote.source}</small>
                {s.quote.raw && (
                  <details>
                    <summary>Original reply</summary>
                    <p className="preserve">{s.quote.raw}</p>
                  </details>
                )}
              </div>
            )}
            {s.sent && !t.booking && (
              <div className="row">
                {!s.linkActive ? <small>Link expired</small> : props.mode === "live" && !s.quote && (
                  <small>Check the test inbox for the repair estimate request for {s.name}. Open its private link on this computer to submit the quote.</small>
                )}
                <button onClick={() => setPaste(i)}>
                  <ClipboardPaste />
                  Paste reply
                </button>
              </div>
            )}
            {paste === i && !t.booking && (
              <Paste {...props} index={i} close={() => setPaste(null)} />
            )}
          </section>
        );
      })}
      {!t.booking && (
        <p className="reminder">
          <Clock3 />
          After 24 hours without a reply, the board reminds you to follow up
          with that shop.
        </p>
      )}
    </div>
  );
}
