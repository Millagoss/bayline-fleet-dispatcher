import type { Panel } from "./Panel";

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
