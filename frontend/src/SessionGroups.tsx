import { useEffect, useRef, useState } from "react";
import type { SessionSpec } from "./api";

export type Groups = Pick<SessionSpec, "elective_group" | "shared_with">;
type Booking = Partial<Groups> & { lecturer: string; room_type: string; hours: number | ""; cohorts: string[] };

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
    if (pair.some(x => x.lecturer !== row.lecturer || x.room_type !== row.room_type))
      return "Choose the same primary lecturer and room type for both bookings.";
  }
  return "";
}

export function SessionGroups({ row, change, error }: {
  row: Partial<Groups>; change: (values: Groups) => void; error: string;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [typing, setTyping] = useState(false);
  const showError = error && !typing;
  useEffect(() => {
    if (details.current && (row.elective_group || row.shared_with || error)) details.current.open = true;
  }, [row.elective_group, row.shared_with, error]);
  return <details className="adv full" ref={details} onInput={() => setTyping(true)} onBlur={() => setTyping(false)}>
    <summary>Electives and shared practicals</summary>
    <div className="group-inputs">
      <label>Elective group (optional)
        <input autoComplete="off" aria-label="Elective group" list="elective-groups" placeholder="Enter elective group name"
          aria-invalid={!!showError && !!row.elective_group} disabled={!!row.shared_with} value={row.elective_group ?? ""}
          onChange={e => change({ elective_group: e.target.value.trimStart() || null, shared_with: null })}
          onBlur={e => { if (e.target.value.endsWith(" ")) change({ elective_group: e.target.value.trim() || null, shared_with: null }); }} />
        <span>Use one name for options taught at the same time to the same cohorts.</span>
      </label>
      <label>Shared practical (optional)
        <input autoComplete="off" aria-label="Shared practical" list="shared-links" placeholder="Enter shared practical name"
          aria-invalid={!!showError && !!row.shared_with} disabled={!!row.elective_group} value={row.shared_with ?? ""}
          onChange={e => change({ shared_with: e.target.value.trimStart() || null, elective_group: null })}
          onBlur={e => { if (e.target.value.endsWith(" ")) change({ shared_with: e.target.value.trim() || null, elective_group: null }); }} />
        <span>Link two separate bookings by name. For one room together, select both cohorts and leave this blank.</span>
      </label>
    </div>
    {showError && <span role="alert" className="field-error">{error}</span>}
  </details>;
}
