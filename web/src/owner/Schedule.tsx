import { useState } from "react";
import { BriefcaseBusiness, Pencil, Truck } from "lucide-react";
import { cents, date, money } from "../shared/api";
import type { Panel } from "./Panel";

const states = ["available", "busy", "on hold", "missing equipment"];

export function Schedule({ t, zone, busy, mutate }: Panel) {
  const [editing, edit] = useState(false);
  const [scheduled, schedule] = useState(!!t.job);
  const job = t.job;
  const input = (value?: string) => (value ? date(value, zone, "input") : "");

  const existing = job
    ? { name: job.name, start: input(job.start), end: input(job.end) }
    : null;

  return editing ? (
    <form
      className="stack inset"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const job = scheduled
          ? {
              name: data.get("name"),
              start: data.get("start"),
              end: data.get("end"),
            }
          : null;
        if (
          await mutate(
            t.id + "/schedule",
            {
              version: t.version,
              job,
              transfer: cents(data.get("transfer")),
              impact: cents(data.get("impact")),
              spare: data.get("spare"),
            },
            "Schedule updated",
          )
        )
          edit(false);
      }}
    >
      <h3>Job and coverage</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={scheduled}
          onChange={(e) => schedule(e.target.checked)}
        />
        Upcoming customer job
      </label>
      {scheduled && (
        <>
          <label>
            Customer job
            <input name="name" required defaultValue={job?.name} />
          </label>
          <div className="pair">
            <label>
              Starts · {zone}
              <input
                type="datetime-local"
                name="start"
                required
                defaultValue={existing?.start}
              />
            </label>
            <label>
              Ends · {zone}
              <input
                type="datetime-local"
                name="end"
                required
                defaultValue={existing?.end}
              />
            </label>
          </div>
        </>
      )}
      <label>
        Van 12 availability
        <select name="spare" defaultValue={t.spare}>
          {states.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <small>
        Available means equipped and free from one hour before the job through
        its end.
      </small>
      <div className="pair">
        <label>
          Extra reassignment cost ($)
          <input
            name="transfer"
            required
            type="number"
            min="0"
            step=".01"
            defaultValue={t.transfer / 100}
          />
        </label>
        <label>
          Missed job estimate ($)
          <input
            name="impact"
            required
            type="number"
            min="0"
            step=".01"
            defaultValue={t.impact / 100}
          />
        </label>
      </div>
      <div className="row">
        <button disabled={busy} className="primary">
          Save changes
        </button>
        <button
          type="button"
          onClick={() => {
            edit(false);
            schedule(!!job);
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  ) : (
    <div className="schedule">
      <div className="row">
        <BriefcaseBusiness />
        <div>
          <small>Next job</small>
          <h3>{job?.name || "None scheduled"}</h3>
          {job && (
            <p>
              {date(job.start, zone)} – {date(job.end, zone, "time")}
            </p>
          )}
        </div>
      </div>
      <div className="row">
        <Truck />
        <div>
          <small>Backup van</small>
          <h3>Van 12</h3>
          <select
            aria-label="Set Van 12 availability"
            disabled={busy || !!t.booking}
            className="compact"
            value={t.spare}
            onChange={(e) =>
              mutate(
                t.id + "/schedule",
                {
                  version: t.version,
                  job: existing,
                  transfer: t.transfer,
                  impact: t.impact,
                  spare: e.target.value,
                },
                "Coverage recalculated",
              )
            }
          >
            {states.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="estimates">
        <small>Estimated costs</small>
        <p>
          Reassign <b>{money(t.transfer)}</b>
        </p>
        <p>
          Miss job <b>{money(t.impact)}</b>
        </p>
      </div>
      <button
        className="icon"
        aria-label="Edit schedule and costs"
        onClick={() => edit(true)}
      >
        <Pencil />
      </button>
    </div>
  );
}
