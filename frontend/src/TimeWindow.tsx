import { useId } from "react";
import type { Rules } from "./api";

type Timed = { time_window?: string | null; hours: number | "" };

export function commonWindow(rows: Timed[]) {
  const first = rows[0]?.time_window ?? null;
  return rows.every(row => (row.time_window ?? null) === first) ? first : null;
}

const clock = (h: number) => `${String(h).padStart(2, "0")}:00`;

export function timeWindowError(row: Timed, rules?: Rules) {
  if (!row.hours) return "";
  if (!rules) return "Teaching hours are unavailable. Check the rules before adding this session.";
  const { operating_hours: day, lunch } = rules;
  let { start, end } = day;
  if (row.time_window === "after_lunch") start = Math.max(start, lunch.end);
  else if (row.time_window === "before_lunch") end = Math.min(end, lunch.start);
  else if (row.time_window) {
    const [from, to] = row.time_window.split("-").map(Number);
    start = Math.max(start, from);
    end = Math.min(end, to);
  }
  const longest = lunch.enabled
    ? Math.max(0, Math.min(end, lunch.start) - start, end - Math.max(start, lunch.end))
    : Math.max(0, end - start);
  if (row.hours <= longest) return "";
  const available = longest ? `The longest available block is ${longest} h.` : "No teaching time is available in this window.";
  return `This ${row.hours} h session won’t fit. ${available} Choose another time or adjust the session hours.`;
}

export function TimeWindow({ row, rows, rules, change }: {
  rules?: Rules;
  row: Timed; rows: Timed[]; change: (value: string | null, all: boolean) => void;
}) {
  const error = timeWindowError(row, rules);
  const errorId = useId();
  const validation = { "aria-invalid": !!error, "aria-describedby": error ? errorId : undefined };
  const value = row.time_window ?? null;
  const custom = value?.includes("-");
  const { start, end } = rules?.operating_hours ?? { start: 8, end: 17 };
  const [from, to] = custom ? value!.split("-").map(Number) : [start, end];
  const options = (low: number, high: number) => Array.from({ length: high - low + 1 }, (_, i) =>
    <option key={low + i} value={low + i}>{clock(low + i)}</option>);
  return <div className="row full time-window">
    <label>Session time
      <select {...validation} value={custom ? "custom" : value ?? ""} onChange={e => {
        const selected = e.target.value;
        change(selected === "custom" ? `${start}-${end}` : selected || null, false);
      }}>
        <option value="">Any teaching time</option>
        <option value="before_lunch">Before lunch{rules && ` (by ${clock(rules.lunch.start)})`}</option>
        <option value="after_lunch">After lunch{rules && ` (from ${clock(rules.lunch.end)})`}</option>
        <option value="custom">Custom hours</option>
      </select>
    </label>
    {custom && <>
      <label>From<select {...validation} value={from} onChange={e => change(`${e.target.value}-${to}`, false)}>
        {options(Math.min(start, from), to - 1)}
      </select></label>
      <label>Until<select {...validation} value={to} onChange={e => change(`${from}-${e.target.value}`, false)}>
        {options(from + 1, Math.max(end, to))}
      </select></label>
    </>}
    {rows.some(other => (other.time_window ?? null) !== value) &&
      <button type="button" className="ghost small" onClick={() => change(value, true)}>Apply to all sessions in this course unit</button>}
    {error ? <span className="field-error" id={errorId}>{error}</span> :
      value && <span className="small muted">The full session must fit within this time.</span>}
  </div>;
}
