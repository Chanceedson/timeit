export interface Hours { cohort: string; total: number; practical: number; theory: number }

export function cohortHours(sessions: { cohorts: string[]; hours: number | ""; kind: string }[]): Hours[] {
  const rows = new Map<string, Hours>();
  for (const s of sessions) {
    for (const cohort of s.cohorts) {
      const row = rows.get(cohort) ?? { cohort, total: 0, theory: 0, practical: 0 };
      if (s.kind && s.hours) {
        row.total += s.hours;
        row[s.kind === "practical" ? "practical" : "theory"] += s.hours;
      }
      rows.set(cohort, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.cohort.localeCompare(b.cohort));
}

export function requirementErrors(total: number | null, practical: number | null) {
  const invalid = (n: number | null) => n !== null && (!Number.isInteger(n) || n < 0 || n > 20);
  return {
    total: invalid(total) ? "Enter 0–20 whole hours." : "",
    practical: invalid(practical) ? "Enter 0–20 whole hours." :
      total !== null && practical !== null && practical > total ? "Practical hours cannot exceed the total." : "",
  };
}

export function compareHours(row: Hours, total: number | null, practical: number | null) {
  const gaps: string[] = [];
  function gap(delta: number, type: string) {
    if (delta) gaps.push(`${Math.abs(delta)} h ${type} ${delta > 0 ? "missing" : "over"}`);
  }
  if (total !== null) gap(total - row.total, "total");
  if (practical !== null) gap(practical - row.practical, "practical");
  if (total !== null && practical !== null) gap(total - practical - row.theory, "theory");
  return gaps;
}

export function WeeklyHours({ rows, total, practical, change }: {
  rows: Hours[]; total: number | null; practical: number | null;
  change: (total: number | null, practical: number | null) => void;
}) {
  const errors = requirementErrors(total, practical);
  const invalid = errors.total || errors.practical;
  const same = rows.length > 0 && rows.every(r => r.total === rows[0].total && r.practical === rows[0].practical);
  const field = (label: string, value: number | null, error: string, set: (n: number | null) => void) => (
    <label>{label}
      <input type="text" inputMode="numeric" autoComplete="off" placeholder="Optional" value={value ?? ""}
        aria-label={label + " hours per week"} aria-invalid={!!error}
        onChange={e => {
          const raw = e.target.value;
          if (!raw) set(null);
          else if (/^\d+$/.test(raw) && raw.length <= 6) set(Number(raw));
        }} />
      {error && <span className="field-error" role="alert">{error}</span>}
    </label>
  );
  return <div className="weekly">
    <div className="requirements">
      <div className="hour-title"><strong>Required per week</strong>
        {same && rows[0].total > 0 && rows[0].total <= 20 && <button type="button" className="ghost small"
          onClick={() => change(rows[0].total, rows[0].practical)}>Use scheduled hours</button>}
      </div>
      <div className="hour-inputs">
        {field("Total", total, errors.total, n => change(n, practical))}
        {field("Practical", practical, errors.practical, n => change(total, n))}
        <div>Theory<output>{!invalid && total !== null && practical !== null ? (total - practical) + " h" : "—"}</output></div>
      </div>
    </div>
    <div className="scheduled" aria-live="polite">
      <strong>Scheduled per week</strong>
      {!rows.length ? <p className="muted">Select a cohort to check its hours.</p> :
      <table><thead><tr><th>Cohort</th><th>Total</th><th>Practical</th><th>Theory</th><th>Status</th></tr></thead>
        <tbody>{rows.map(r => {
          const gaps = compareHours(r, total, practical);
          const checked = !invalid && (total !== null || practical !== null);
          return <tr key={r.cohort}><td>{r.cohort}</td><td>{r.total} h</td><td>{r.practical} h</td><td>{r.theory} h</td>
            <td className={!checked ? "muted" : gaps.length ? "unmet" : "met"}>
              {!checked ? "Not checked" : gaps.length ? gaps.join(", ") : total === null ? "Practical hours met" : "Hours match"}
            </td>
          </tr>;
        })}</tbody>
      </table>}
    </div>
  </div>;
}
