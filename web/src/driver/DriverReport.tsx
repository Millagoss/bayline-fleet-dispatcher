import { useState } from "react";
import { ArrowRight, ShieldAlert, Truck } from "lucide-react";
import { api, type ReportReceipt } from "../shared/api";
import { DriverArea } from "./DriverArea";
import { DriverReceipt } from "./DriverReceipt";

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
