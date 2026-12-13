import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ShieldAlert,
  Truck,
  Wrench,
} from "lucide-react";
import { api, cents, date, type Quote, type ReportReceipt } from "./api";
import { DriverReceipt } from "./Clarification";
import { DriverArea } from "./Nearby";
import { ticketLink } from "./navigation";

export function DriverReport({ token }: { token: string }) {
  const [receipt, setReceipt] = useState<ReportReceipt>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (receipt)
    return <DriverReceipt receipt={receipt} reset={() => {
      setReceipt(undefined);
      setError("");
    }} />;
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true);
        try {
          const result = await api<ReportReceipt>(
            "report",
            { report: data.get("report"), urgent: data.has("urgent"), area: data.get("area") },
            token,
          );
          setReceipt(result);
        } catch (e) {
          setError(String(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="row">
        <span className="publicIcon">
          <Truck />
        </span>
        <div>
          <span className="eyebrow">Van 07 · Issue report</span>
          <h1>What happened?</h1>
        </div>
      </div>
      <label>
        Describe the problem
        <textarea
          name="report"
          rows={5}
          required
          minLength={4}
          maxLength={1600}
          placeholder="What did you notice, and when?"
        />
      </label>
      <DriverArea />
      <label className="check">
        <input type="checkbox" name="urgent" /> Flag as urgent{" "}
        <ShieldAlert size={17} />
      </label>
      <p className="dim">Reporting puts this van on hold for review.</p>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      <button disabled={busy} className="primary">
        {busy ? "Submitting report…" : "Send report"} <ArrowRight />
      </button>
    </form>
  );
}

type QuoteFieldsProps = {
  initial?: Partial<Quote>;
  zone: string;
  local?: boolean;
};
export function QuoteFields({ initial, zone, local }: QuoteFieldsProps) {
  const value = (v?: string) => (v ? (local ? v : date(v, zone, "input")) : "");
  return (
    <>
      <label>
        Total repair price (USD)
        <input
          name="price"
          type="number"
          step=".01"
          min=".01"
          defaultValue={initial?.price ? initial.price / 100 : ""}
          required
        />
      </label>
      <label>
        Drop-off · {zone}
        <input
          type="datetime-local"
          name="dropoff"
          defaultValue={value(initial?.dropoff)}
          required
        />
      </label>
      <label>
        Ready for pickup · {zone}
        <input
          type="datetime-local"
          name="pickup"
          defaultValue={value(initial?.pickup)}
          required
        />
      </label>
      <label>
        Conditions
        <textarea
          name="conditions"
          rows={2}
          maxLength={800}
          defaultValue={initial?.conditions}
        />
      </label>
    </>
  );
}

export function readQuote(data: FormData) {
  return {
    price: cents(data.get("price")),
    pickup: data.get("pickup"),
    dropoff: data.get("dropoff"),
    conditions: data.get("conditions"),
  };
}

type ShopData = {
  shop: string;
  vehicle: string;
  request: string;
  quote: Partial<Quote>;
};
export function ShopReply({
  params,
  zone,
  owner,
}: {
  params: string[];
  zone: string;
  owner: boolean;
}) {
  const [id, index, token] = params;
  const path = "quote/" + id + "/" + index;
  const [data, setData] = useState<ShopData>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    api<ShopData>(path, undefined, token)
      .then(setData)
      .catch((e) => setError(String(e)));
  }, [path, token]);
  if (sent)
    return (
      <div className="card stack" role="status">
        <span className="publicIcon">
          <CheckCircle2 />
        </span>
        <h1>Quote submitted</h1>
        <p>
          You can revise it here until the owner approves a repair or the link
          expires.
        </p>
        {owner && (
          <a className="button primary" href={ticketLink(id, "plan")}>
            View repair plan <ArrowRight />
          </a>
        )}
        <button onClick={() => location.reload()}>Review submission</button>
      </div>
    );
  return (
    <>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading repair request…</p>}
      {data && (
        <form
          className="card stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api(path, readQuote(new FormData(e.currentTarget)), token);
              setSent(true);
            } catch (e) {
              setError(String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="row">
            <span className="publicIcon">
              <Wrench />
            </span>
            <div>
              <span className="eyebrow">
                {data.shop} · {data.vehicle}
              </span>
              <h1>Repair estimate</h1>
            </div>
          </div>
          <p className="preserve">{data.request}</p>
          <QuoteFields initial={data.quote} zone={zone} />
          <button disabled={busy} className="primary">
            {busy
              ? "Saving…"
              : data.quote.price
                ? "Update quote"
                : "Submit quote"}
          </button>
        </form>
      )}
    </>
  );
}
