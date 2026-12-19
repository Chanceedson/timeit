import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, ROOM_TYPES, type Diagnostic, type Schedule } from "./api";
import { GenerateButton, usePending } from "./Autosave";

const destinations: Record<string, string> = {
  hours: "Edit teaching hours", lunch: "Edit lunch break", blocks: "Edit room availability",
  pairs: "Edit linked practicals", "add-room": "Add room", "add-course": "Add course", courses: "Edit courses",
};

export function Diagnostics() {
  const pending = usePending();
  const { data: schedule } = useQuery<Schedule | null>({ queryKey: ["schedule"], enabled: false });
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
      : !draft.sessions.length ? <p>Add a weekly session to begin. <Link to="/" hash="add-course">Add course</Link></p>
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
      </> : <p>{schedule ? "A timetable was generated." : "Capacity and weekly hours pass the initial checks. Generate the timetable to test all scheduling rules."}</p>}
    {health.data?.warnings.map(w => <p className="note" key={w}>{w}</p>)}
  </div>;
}
