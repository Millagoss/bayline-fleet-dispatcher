import { useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarCheck,
  CheckCircle2,
  CircleAlert,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { api, date, money, type Availability } from "../shared/api";
import type { Panel } from "./Panel";
import { Resolve } from "./Resolve";
import { Schedule } from "./Schedule";
import { Transport } from "./Nearby";
import { MailPreview } from "./MailPreview";
import { ticketLink } from "../navigation";

function Booking(props: Panel) {
  const { t, zone, busy, mutate, mode } = props;
  const booking = t.booking!;
  const confirmed = booking.state === "sent";
  return (
    <div className="stack inset">
      <h3>
        <CalendarCheck />
        {booking.event_id ? "Repair booked" : "Booking pending"} ·{" "}
        {t.shops[booking.index].name}
      </h3>
      <div>
        <p>
          {date(booking.event.start.dateTime, zone, "full")} –{" "}
          {date(booking.event.end.dateTime, zone, "full")}
        </p>
        <p>
          {booking.use_spare ? "Job assigned to Van 12." : "No reassignment."}{" "}
          {t.vehicle} remains on hold.
        </p>
      </div>
      <p className={confirmed ? "success" : "warning"}>
        {confirmed
          ? "Confirmation sent" + (mode === "demo" ? " in simulation" : "")
          : "Action status · " + booking.state.replace("_", " ")}
      </p>
      <details>
        <summary>Calendar and confirmation details</summary>
        <p>{booking.event.summary}</p>
        <small>Event · {booking.event_id || "Pending"}</small>
        <MailPreview id={t.id} name={t.shops[booking.index].name} recipient={t.shops[booking.index].email} body={booking.body} booking />
        <small>Message · {booking.message_id || "Pending"}</small>
      </details>
      {["failed", "calendar_failed"].includes(booking.state) && (
        <button
          disabled={busy}
          onClick={() => mutate(t.id + "/retry", {}, "Status updated")}
        >
          Retry {booking.event_id ? "confirmation only" : "calendar booking"}
        </button>
      )}
      {booking.state === "uncertain" && <Resolve {...props} index="booking" />}
    </div>
  );
}

function Compare(props: Panel) {
  const { t, zone, mode, mutate, busy } = props;
  const { options, fingerprint } = t.plan;
  const needsCheck = mode === "live" && !t.booking && t.plan.best !== null;
  const [calendar, setCalendar] = useState<Availability | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const checking = needsCheck && !calendar && !error;
  const best = needsCheck ? calendar?.best : t.plan.best;
  const blocked = calendar?.blocked ?? {};
  const conflicts = options.filter((o) => blocked[o.index]);
  const top = options.find((option) => option.index === best);
  const [review, setReview] = useState<number | null>(null);
  const [explanation, explain] = useState("");
  const choice = review === null ? null : t.shops[review];
  const selected = options.find((o) => o.index === review);
  const other = options.filter(o => o.covered && o.index !== best && !blocked[o.index]).sort((a, b) => a.total - b.total)[0];
  const difference = other && top ? other.total - top.total : 0;

  // The parent remounts this view on quote or coverage changes, not on each board poll.
  useEffect(() => {
    if (!needsCheck) return;
    let current = true;
    api<Availability>(
      "owner/" +
        t.id +
        "/availability?version=" +
        t.version +
        "&fingerprint=" +
        fingerprint,
    )
      .then((result) => {
        if (current) setCalendar(result);
      })
      .catch((e) => {
        if (current)
          setError(e instanceof Error ? e.message : "Calendar unavailable.");
      });
    return () => {
      current = false;
    };
  }, [needsCheck, t.id, t.version, fingerprint, attempt]);

  function checkAgain() {
    setReview(null);
    explain("");
    setCalendar(null);
    setError("");
    setAttempt((n) => n + 1);
  }

  return (
    <>
      {needsCheck && (
        <div className="availability" role="status">
          <div className="between">
            <h3>
              <CalendarCheck />
              {checking
                ? "Checking Google Calendar…"
                : error
                  ? "Calendar check failed"
                  : conflicts.length
                    ? top
                      ? "One repair window is busy"
                      : "No free repair window"
                    : "Calendar clear"}
            </h3>
            {!checking && (
              <button className="link" disabled={busy} onClick={checkAgain}>
                <RefreshCw />
                Check again
              </button>
            )}
          </div>
          {error && <p className="warning">{error}</p>}
          {!!conflicts.length && (
            <div className="warning">
              <p>
                Booking reserves the full time from drop-off to pickup. Ask for
                revised times or update a test quote.
              </p>
              {conflicts.map(({ index }) => {
                const shop = t.shops[index];
                const q = shop.quote!;
                return (
                  <div className="between conflict" key={index}>
                    <div>
                      <strong>{shop.name}</strong> · {blocked[index]}
                      <p>
                        {date(q.dropoff, zone, "full")} –{" "}
                        {date(q.pickup, zone, "full")} ({zone.replace("_", " ")}
                        )
                      </p>
                    </div>
                    <a
                      className="button"
                      href={ticketLink(t.id, "requests")}
                    >
                      View requests{" "}
                      <ArrowRight />
                    </a>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {!t.booking &&
        !checking &&
        !error &&
        (top ? (
          <div className="recommend">
            <div className="recommendText">
              <Sparkles />
              <div>
                <span className="eyebrow">Recommended plan</span>
                <h2>
                  {t.shops[top.index].name} · {money(top.total)}
                </h2>
                <p>
                  {t.shops[top.index].transport !== undefined && <>Includes {money(t.shops[top.index].transport!)} transport. </>}
                  {top.reason}{" "}
                  {other?.covered &&
                    (difference > 0
                      ? "Saves " +
                        money(difference) +
                        " over the next best covered plan."
                      : "Tied on cost. Earlier pickup wins.")}
                </p>
                {mode === "live" && !conflicts.length && (
                  <button
                    className="link"
                    onClick={async () => {
                      const result = await api<{ explanation: string } | null>(
                        "owner/" + t.id + "/explain",
                      );
                      explain(
                        result?.explanation ||
                          "Gemini unavailable. The rule-based comparison is shown above.",
                      );
                    }}
                  >
                    Explain the trade-off
                  </button>
                )}
                {explanation && <p>{explanation}</p>}
              </div>
            </div>
            <button className="primary" onClick={() => setReview(top.index)}>
              Review booking <ArrowRight />
            </button>
          </div>
        ) : (
          !conflicts.length && (
            <div className="warning">
              <strong>No plan covers this job.</strong> Check the times, arrange
              a spare van or reschedule before booking.
            </div>
          )
        ))}
      {choice?.quote &&
        selected &&
        top &&
        !blocked[selected.index] &&
        !t.booking && (
          <form
            key={selected.index}
            className="inset stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await mutate(
                  t.id + "/approve",
                  {
                    version: t.version,
                    fingerprint,
                    index: review,
                    checked: true,
                  },
                  "Booking status updated",
                )
              )
                setReview(null);
              else if (needsCheck) checkAgain();
            }}
          >
            <h3>
              Approve {choice.name} · {money(selected.total)} total impact
            </h3>
            <div>
              <p>
                Repair {money(choice.quote.price)} ·{" "}
                {date(choice.quote.dropoff, zone, "full")} to{" "}
                {date(choice.quote.pickup, zone, "full")}
              </p>
              <p>{choice.transport === undefined ? "Transport excluded" : "Transport " + money(choice.transport)}</p>
              <p>{choice.quote.conditions}</p>
              <p>
                {selected.use_spare
                  ? "Assign the job to Van 12."
                  : "Keep current assignment."}
              </p>
            </div>
            <p>
              Create one calendar event and send confirmation to{" "}
              <b>{choice.email}</b>. The safety hold stays in place.
            </p>
            <label className="check">
              <input type="checkbox" required />I checked the shop slot and
              driver availability.
            </label>
            <div className="row">
              <button disabled={busy} className="primary">
                Approve &amp; book {mode === "demo" && "(demo)"}
              </button>
              <button type="button" onClick={() => setReview(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      <div>
        <div className="between sectionHead">
          <h3>Quote comparison</h3>
          <small>Includes 1 hr of prep time</small>
        </div>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>Repair shop</th>
                <th>Repair</th>
                <th>Pickup</th>
                <th>Job coverage</th>
                <th>Total impact</th>
              </tr>
            </thead>
            <tbody>
              {options.map((o) => {
                const s = t.shops[o.index];
                const q = s.quote!;
                return (
                  <tr
                    key={o.index}
                    className={o.index === best ? "winner" : ""}
                  >
                    <td>
                      <strong>{s.name}</strong>
                      <small>{o.hours}h downtime</small>
                    </td>
                    <td>{money(q.price)}<small>{s.transport === undefined ? "Transport excluded" : "+" + money(s.transport) + " transport"}</small>
                      {s.place && <small>{s.place.distance} km straight-line</small>}</td>
                    <td>
                      {date(q.pickup, zone, "full")}
                      {blocked[o.index] && (
                        <small className="risk">Calendar busy</small>
                      )}
                    </td>
                    <td>
                      {o.covered ? (
                        <span className="ok">
                          <CheckCircle2 />
                          {t.job
                            ? o.use_spare
                              ? "Van 12"
                              : t.vehicle
                            : "No job"}
                        </span>
                      ) : (
                        <span className="risk">
                          <CircleAlert />
                          At risk
                        </span>
                      )}
                      {o.extra > 0 && (
                        <small>
                          +{money(o.extra)}{" "}
                          {o.use_spare ? "transfer" : "missed job"}
                        </small>
                      )}
                    </td>
                    <td>
                      <strong>{money(o.total)}</strong>
                      {!t.booking &&
                        top &&
                        o.covered &&
                        !blocked[o.index] &&
                        o.index !== best && (
                          <button
                            className="link"
                            onClick={() => setReview(o.index)}
                          >
                            Review
                          </button>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <details className="math">
          <summary>How the totals are calculated</summary>
          <p>
            Repair price plus transport and the cost of moving the job or the estimated loss
            if it is missed. Downtime is shown separately. Only covered plans
            qualify.
          </p>
          {options.map((o) => (
            <p key={o.index}>
              <strong>{t.shops[o.index].name}</strong> · {o.reason}
            </p>
          ))}
        </details>
      </div>
    </>
  );
}

export function RepairPlan(props: Panel & { requests: string }) {
  const { t, requests } = props;
  return (
    <div className="stack">
      <Schedule {...props} key={t.version} />
      <Transport {...props} key={'transport-' + t.version} />
      {t.booking && <Booking {...props} />}
      {!t.booking && t.plan.options.length === 1 && t.shops.length > 1 && (
        <div className="between dim">
          <p>
            Only one quote is available. You can request another before booking.
          </p>
          <a href={requests}>View requests</a>
        </div>
      )}
      {t.plan.options.length ? (
        <Compare key={t.version + t.plan.fingerprint} {...props} />
      ) : (
        <div className="inset stack">
          <h3>Waiting for repair estimates</h3>
          <p>Review the requests or enter a shop’s reply to compare options.</p>
          <a className="button primary" href={requests}>
            Open requests <ArrowRight />
          </a>
        </div>
      )}
    </div>
  );
}
