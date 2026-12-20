import { useEffect, useId, useRef, useState } from "react";
import type { Dataset, SessionSpec } from "./api";

export function LabAssignment({ rooms, value, change }: {
  rooms: Dataset["rooms"]; value?: string | null; change: (lab: string | null) => void;
}) {
  const name = useId();
  const labs = rooms.filter(r => r.type === "technical_lab");
  return <fieldset className="full split-practical">
    <legend>Technical lab assignment</legend>
    <label><input type="radio" name={name} checked={!value} onChange={() => change(null)} />Automatic</label>
    <label><input type="radio" name={name} checked={!!value} disabled={!labs.length}
      onChange={() => change(labs[0].name)} />Choose a lab</label>
    {value && <label>Required lab
      <select value={value} onChange={e => change(e.target.value)}>
        {!labs.some(r => r.name === value) && <option disabled value={value}>{value} (unavailable)</option>}
        {labs.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
      </select>
    </label>}
    <div className="muted small">{!labs.length ? "Add a technical lab in Rooms first." : value
      ? "Only this lab will be used for this session, including separate cohort bookings."
      : "The scheduler can use any available technical lab."}</div>
  </fieldset>;
}

export type Groups = Pick<SessionSpec, "elective_group" | "shared_with">;
type Booking = Partial<Groups> & { lecturer: string; room_type: string; hours: number | ""; cohorts: string[]; kind: string; split_by_cohort?: boolean };

export function canSplit(row: Booking) {
  return row.kind === "practical" && row.room_type === "technical_lab" && row.cohorts.length > 1 &&
    !row.shared_with && !row.elective_group;
}

export function SplitPractical({ row, change }: { row: Booking; change: (value: boolean) => void }) {
  const name = useId();
  if (row.kind !== 'practical' || row.room_type !== 'technical_lab') return null;
  const eligible = canSplit(row);
  const hint = row.shared_with ? 'These cohorts already have separate linked bookings. Use the sharing option on the first booking to combine them.'
    : row.elective_group ? 'Elective options run at the same time and cannot be split by cohort.'
    : !eligible ? 'Select at least two attending cohorts to enable separate bookings.'
    : row.split_by_cohort ? 'Each cohort gets the full session in the same lab, across lunch or on consecutive days.'
    : 'All selected cohorts attend together. Choose separate bookings if the lab cannot accommodate everyone.';
  return <fieldset className="full split-practical" aria-describedby={`${name}-hint`}>
    <legend>Technical lab attendance</legend>
    <label>
      <input type="radio" name={name} value="together" disabled={!!row.shared_with} checked={!row.shared_with && !row.split_by_cohort} onChange={() => change(false)} />
      Share one lab session
    </label>
    <label>
      <input type="radio" name={name} value="separate" disabled={!eligible} checked={!!row.shared_with || !!row.split_by_cohort} onChange={() => change(true)} />
      Split practical by cohort
    </label>
    <div className="muted small" id={`${name}-hint`}>
      {hint}
    </div>
  </fieldset>;
}

export function groupError(row: Booking, all: Booking[]) {
  if (row.elective_group) {
    const options = all.filter(x => x.elective_group === row.elective_group);
    if (options.some(x => x.hours !== row.hours)) return "Use the same hours for every option in this group.";
    if (options.some(x => x.cohorts.length !== row.cohorts.length || x.cohorts.some(c => !row.cohorts.includes(c))))
      return "Select the same cohorts for every option in this group.";
  }
  if (row.shared_with) {
    const pair = all.filter(x => x.shared_with === row.shared_with);
    if (pair.length !== 2) return `Use this name on exactly two bookings. Currently linked: ${pair.length}.`;
    if (pair.some(x => x.kind !== "practical" || x.room_type !== "technical_lab") || pair[0].cohorts.some(c => pair[1].cohorts.includes(c)))
      return "Linked practicals require a technical lab and different cohorts.";
    if (pair.some(x => x.lecturer !== row.lecturer || x.room_type !== row.room_type))
      return "Choose the same primary lecturer and room type for both bookings.";
  }
  return "";
}

export function SessionGroups({ row, change, error }: {
  row: Booking; change: (values: Groups) => void; error: string;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [typing, setTyping] = useState(false);
  const showError = error && !typing;
  useEffect(() => {
    if (details.current && (row.elective_group || row.shared_with || error)) details.current.open = true;
  }, [row.elective_group, row.shared_with, error]);
  if (row.split_by_cohort) return null;
  return <details className="adv full" ref={details} onInput={() => setTyping(true)} onBlur={() => setTyping(false)}>
    <summary>{row.shared_with ? "Linked practical" : "Elective group"}</summary>
    <div className="group-inputs">
      <label>Elective group (optional)
        <input autoComplete="off" aria-label="Elective group" list="elective-groups" placeholder="Enter elective group name"
          aria-invalid={!!showError && !!row.elective_group} disabled={!!row.shared_with} value={row.elective_group ?? ""}
          onChange={e => change({ elective_group: e.target.value.trimStart() || null, shared_with: null })}
          onBlur={e => { if (e.target.value.endsWith(" ")) change({ elective_group: e.target.value.trim() || null, shared_with: null }); }} />
        <span>Use one name for options taught at the same time to the same cohorts.</span>
      </label>
      {row.shared_with && <label>Shared practical link
        <input autoComplete="off" aria-label="Shared practical" list="shared-links" placeholder="Enter shared practical name"
          aria-invalid={!!showError && !!row.shared_with} disabled={!!row.elective_group} value={row.shared_with ?? ""}
          onChange={e => change({ shared_with: e.target.value.trimStart() || null, elective_group: null })}
          onBlur={e => { if (e.target.value.endsWith(" ")) change({ shared_with: e.target.value.trim() || null, elective_group: null }); }} />
        <span>Existing pair of separate technical lab bookings.</span>
      </label>}
    </div>
    {showError && <span role="alert" className="field-error">{error}</span>}
  </details>;
}
