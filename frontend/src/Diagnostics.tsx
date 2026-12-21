import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, ROOM_TYPES, type Diagnostic, type RetakerClash, type Schedule } from "./api";
import { GenerateButton, usePending } from "./Autosave";

const destinations: Record<string, string> = {
  hours: "Edit teaching hours", lunch: "Edit lunch break", blocks: "Edit room availability",
  "add-room": "Add room", "add-course": "Add course unit", courses: "Edit course units",
};

const hour = (value: number) => `${String(value).padStart(2, "0")}:00`;

function RetakerWarnings({ rows }: { rows: RetakerClash[] }) {
  return <section className="card retaker-warnings">
    <h3 id="retaker-heading">Retaker clashes ({rows.length})</h3>
    {!rows.length ? <p>No retaker clashes detected.</p> : <>
      <p className="note">Warning: these sessions overlap for retakers. You can still use this timetable.</p>
      <div className="retaker-table" role="region" aria-labelledby="retaker-heading" tabIndex={0}>
        <table aria-labelledby="retaker-heading">
          <thead><tr>
            <th scope="col">Retaken course unit</th><th scope="col">Affected cohort</th>
            <th scope="col">Conflicting course unit</th><th scope="col">Day</th><th scope="col">Overlap</th>
          </tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>
            <th scope="row">{row.retaken}<br />
              <Link to="/" hash={"session-" + encodeURIComponent(row.session_id)} aria-label={`Edit ${row.retaken}`}>Edit course unit</Link>
            </th>
            <td data-label="Affected cohort">{row.cohort}</td>
            <td data-label="Conflicting course unit">{row.conflicting}</td>
            <td data-label="Day">{row.day}</td>
            <td data-label="Overlap"><strong>{hour(row.start)}–{hour(row.end)}</strong></td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>;
}

export function Diagnostics() {
  const pending = usePending();
  const { data: schedule } = useQuery<Schedule | null>({ queryKey: ["schedule"], queryFn: api.schedule, staleTime: Infinity });
  const dataset = useQuery({ queryKey: ["dataset"], queryFn: api.dataset });
  const { data: rules } = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const draft = pending.dataset ?? dataset.data;
  const health = useQuery({
    queryKey: ["diagnostic-health", draft, pending.rules],
    queryFn: () => api.health(draft!), enabled: !!draft && !pending.rules && !pending.dataset,
  });
  const issues: Diagnostic[] = schedule?.diagnostics ?? health.data?.diagnostics ?? [];
  const unknown = schedule?.status === "UNKNOWN";
  const invalid = schedule?.status === "MODEL_INVALID";
  return <div className="page diagnostic-page">
    <div className="titlebar"><h2>Diagnostics</h2><GenerateButton longer={unknown} /></div>
    {pending.rules || pending.dataset ? <p>Finish saving your changes to check the current timetable.</p>
      : dataset.error || health.error ? <p role="alert">{(dataset.error ?? health.error)?.message}</p>
      : !draft || (!schedule && !health.data) ? <p role="status">Checking requirements…</p>
      : !draft.sessions.length ? <p>Add a weekly session to begin. <Link to="/" hash="add-course">Add course unit</Link></p>
      : issues.length ? <>
        <h3>{unknown ? "Search inconclusive" : invalid ? "Model error" : "Scheduling conflicts"}</h3>
        {issues.map((issue, i) => <section className="card diagnostic" key={i}>
          <h3>{issue.message}</h3>
          <p>{issue.fix}</p>
          {issue.sessions.map(id => {
            const s = draft.sessions.find(row => row.id === id);
            return s && <div className="diagnostic-row" key={id}>
              <Link to="/" hash={"session-" + encodeURIComponent(id)}>Edit {s.code} {s.name}</Link>
              <span>{s.kind} ({s.hours} h)</span><span>{s.cohorts.join(", ")}</span>
              <span>{draft.lecturers.find(l => l.id === s.lecturer)?.name ?? s.lecturer}</span>
              <span>{ROOM_TYPES.find(r => r.id === s.room_type)?.label}</span>
            </div>;
          })}
          <div className="row">
            {issue.targets.includes("blocks") && rules?.unavailability.filter(block => block.enabled &&
              draft.sessions.some(s => issue.sessions.includes(s.id) && draft.rooms.some(r => r.name === block.room && r.type === s.room_type))
            ).map(block => <Link className="btn" key={block.id} to="/rules" hash={"block-" + encodeURIComponent(block.id)}>
              Edit {block.room} block ({block.days.join(", ")} {block.start}:00–{block.end}:00)
            </Link>)}
            {issue.targets.map(target => {
            const course = target.startsWith("course:");
            const data = course || ["add-room", "add-course", "courses"].includes(target);
            return <Link className="btn" key={target} to={data ? "/" : "/rules"} hash={target}>
              {course ? "Edit " + target.slice(7) + " hours" : destinations[target]}
            </Link>;
          })}</div>
        </section>)}
      </> : <p>{schedule ? "A timetable was generated." : "Initial checks passed. The weekly workload fits within the available teaching hours, and each room type is available for enough hours. Generate the timetable to check for scheduling conflicts."}</p>}
    {!pending.rules && !pending.dataset && schedule?.retaker_clash_details &&
      (schedule.status === "OPTIMAL" || schedule.status === "FEASIBLE") &&
      <RetakerWarnings rows={schedule.retaker_clash_details} />}
    {health.data?.warnings.map(w => <p className="note" key={w}>{w}</p>)}
  </div>;
}
