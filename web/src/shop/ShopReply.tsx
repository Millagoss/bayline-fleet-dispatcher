import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Wrench } from "lucide-react";
import { api, type Quote } from "../shared/api";
import { QuoteFields, readQuote } from "../shared/QuoteFields";
import { ticketLink } from "../navigation";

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
