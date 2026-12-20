import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GenerateButton, queueSave, usePending, flush } from "./Autosave";
import { DeleteButton } from "./Controls";
import { api, DAYS, hh, type Day, type Rules, type Unavailability, type Weight } from "./api";

function HourSelect({ value, onChange, min, max }: { value: number; onChange: (n: number) => void; min: number; max: number }) {
  const opts: number[] = [];
  for (let h = min; h <= max; h++) opts.push(h);
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {opts.map((h) => (
        <option key={h} value={h}>{hh(h)}</option>
      ))}
    </select>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (b: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span>{label}</span>
    </label>
  );
}

function Importance({ value, onChange }: { value: Weight; onChange: (w: Weight) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label="How much the solver should care">
      {(["low", "medium", "high"] as Weight[]).map((w) => (
        <button key={w} type="button" className={value === w ? "on" : ""} onClick={() => onChange(w)}>
          {w[0].toUpperCase() + w.slice(1)}
        </button>
      ))}
    </div>
  );
}

function Card(props: { id?: string; title: string; kind: "hard" | "pref"; hint: string; children: React.ReactNode }) {
  return (
    <section id={props.id} className="card">
      <header>
        <h3>{props.title}</h3>
        <span className={`badge ${props.kind}`}>{props.kind === "hard" ? "Always enforced" : "Preference"}</span>
      </header>
      <p className="hint">{props.hint}</p>
      {props.children}
    </section>
  );
}

export function RulesPage() {
  const qc = useQueryClient();
  const pending = usePending();
  const rulesQ = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const metaQ = useQuery({ queryKey: ["meta"], queryFn: api.meta });
  const draft = pending.rules ?? rulesQ.data;
  const [prefixes, setPrefixes] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: async () => {
      if (!await flush(qc)) throw new Error("Resolve the save error first.");
      return api.resetRules();
    },
    onSuccess: rules => {
      qc.setQueryData(["rules"], rules);
      qc.setQueryData(["schedule"], null);
      setPrefixes(null);
    },
  });
  useEffect(() => {
    if (!draft || !metaQ.data) return;
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    target?.querySelector<HTMLElement>("input, select, button")?.focus();
    target?.scrollIntoView({ block: "center" });
  }, [!!draft, !!metaQ.data]);

  if (!draft || !metaQ.data) return <p className="muted">{rulesQ.error?.message ?? metaQ.error?.message ?? "Loading rules…"}</p>;

  const rooms = pending.dataset?.rooms ?? metaQ.data.rooms;
  const edit = (fn: (d: Rules) => void) => {
    const next = structuredClone(draft);
    fn(next);
    queueSave(qc, "rules", next);
  };
  const editBlock = (id: string, fn: (u: Unavailability) => void) =>
    edit((d) => {
      const u = d.unavailability.find((x) => x.id === id);
      if (u) fn(u);
    });
  const oh = draft.operating_hours;
  const err = reset.error;

  return (
    <div className="page">
      <div className="titlebar"><h2>Scheduling rules</h2><GenerateButton /></div>
      <fieldset className="data-editor" disabled={reset.isPending}>
      <p className="muted">
        Changes save automatically. Every timetable must meet the hard rules. Preferences guide the choice between valid timetables.
      </p>

      <h4 className="group">Always enforced</h4>

      <Card id="hours" title="Teaching hours" kind="hard" hint="No class may start before or end after these times.">
        <div className="row">
          From <HourSelect value={oh.start} min={0} max={23} onChange={(n) => edit((d) => (d.operating_hours.start = n))} />
          to <HourSelect value={oh.end} min={1} max={24} onChange={(n) => edit((d) => (d.operating_hours.end = n))} />
          <span className="muted">Monday to Friday</span>
        </div>
      </Card>

      <Card id="lunch" title="Lunch break" kind="hard" hint="No class of any cohort may run during lunch.">
        <div className="row">
          <Toggle checked={draft.lunch.enabled} onChange={(b) => edit((d) => (d.lunch.enabled = b))} label="Keep lunch free" />
          {draft.lunch.enabled && (
            <>
              from <HourSelect value={draft.lunch.start} min={0} max={23} onChange={(n) => edit((d) => (d.lunch.start = n))} />
              to <HourSelect value={draft.lunch.end} min={1} max={24} onChange={(n) => edit((d) => (d.lunch.end = n))} />
            </>
          )}
        </div>
      </Card>

      <Card
        id="blocks" title="Room availability"
        kind="hard"
        hint="Times when a room is used by another school or is otherwise out of bounds."
      >
        {draft.unavailability.length === 0 && <p className="muted">No blocked periods.</p>}
        {draft.unavailability.map((u) => (
          <div className="block" id={"block-" + u.id} key={u.id}>
            <div className="row">
              <Toggle checked={u.enabled} onChange={(b) => editBlock(u.id, (x) => (x.enabled = b))} label="" />
              <input
                className="grow" autoComplete="off" aria-label="Reason for blocked period"
                placeholder="Reason (e.g. used by School of Computing)"
                value={u.label}
                onChange={(e) => editBlock(u.id, (x) => (x.label = e.target.value))}
              />
              <DeleteButton label={`Delete blocked period for ${u.room}`} onClick={() => edit(d => {
                d.unavailability = d.unavailability.filter(x => x.id !== u.id);
              })} />
            </div>
            <div className="row">
              <select value={u.room} onChange={(e) => editBlock(u.id, (x) => (x.room = e.target.value))}>
                {rooms.map((r) => (
                  <option key={r.name} value={r.name}>{r.name}</option>
                ))}
              </select>
              <div className="chips">
                {DAYS.map((day: Day) => (
                  <button
                    key={day}
                    type="button"
                    className={u.days.includes(day) ? "chip on" : "chip"}
                    onClick={() =>
                      editBlock(u.id, (x) => (x.days = x.days.includes(day) ? x.days.filter((d) => d !== day) : [...x.days, day]))
                    }
                  >
                    {day}
                  </button>
                ))}
              </div>
              <HourSelect value={u.start} min={0} max={23} onChange={(n) => editBlock(u.id, (x) => (x.start = n))} />
              to
              <HourSelect value={u.end} min={1} max={24} onChange={(n) => editBlock(u.id, (x) => (x.end = n))} />
            </div>
          </div>
        ))}
        <button
          type="button"
          className="ghost"
          disabled={!rooms.length}
          title={!rooms.length ? "Add a room on the Data page first" : undefined}
          onClick={() =>
            edit((d) =>
              d.unavailability.push({
                id: `ua-${Date.now()}`,
                label: "",
                room: rooms[0].name,
                days: ["Mon"],
                start: d.operating_hours.start,
                end: d.operating_hours.end,
                enabled: true,
              }),
            )
          }
        >
          + Add blocked period
        </button>
      </Card>

      <h4 className="group">Preferences</h4>

      <Card title="Maths in the morning" kind="pref" hint="Course units whose code starts with these letters should sit inside this window.">
        <div className="row">
          <Toggle checked={draft.math_window.enabled} onChange={(b) => edit((d) => (d.math_window.enabled = b))} label="Use this preference" />
        </div>
        {draft.math_window.enabled && (
          <>
            <div className="row">
              Course unit codes starting with
              <input
                className="short" autoComplete="off" aria-label="Course unit code prefixes"
                value={prefixes ?? draft.math_window.tag_prefixes.join(", ")}
                onBlur={() => setPrefixes(null)}
                onChange={e => {
                  setPrefixes(e.target.value);
                  edit(d => d.math_window.tag_prefixes = e.target.value.split(",").map(s => s.trim()).filter(Boolean));
                }}
              />
              between
              <HourSelect value={draft.math_window.start} min={0} max={23} onChange={(n) => edit((d) => (d.math_window.start = n))} />
              and
              <HourSelect value={draft.math_window.end} min={1} max={24} onChange={(n) => edit((d) => (d.math_window.end = n))} />
            </div>
            <div className="row">
              How much it matters <Importance value={draft.math_window.weight} onChange={(w) => edit((d) => (d.math_window.weight = w))} />
            </div>
          </>
        )}
      </Card>

      <Card title="Spread a course unit over several days" kind="pref" hint="Choose when the same cohort should meet next. If a 3-day spread won’t fit, the solver prefers 2 consecutive days. All sessions stay within Monday to Friday.">
        <div className="row">
          <Toggle checked={draft.spread.enabled} onChange={(b) => edit((d) => (d.spread.enabled = b))} label="Use this preference" />
          {draft.spread.enabled && <Importance value={draft.spread.weight} onChange={(w) => edit((d) => (d.spread.weight = w))} />}
        </div>
        {draft.spread.enabled && <fieldset className="spread-days">
          <legend>Preferred spacing</legend>
          {([2, 3] as const).map(days => <label key={days}>
            <input type="radio" name="spread-days" value={days} checked={draft.spread.days === days}
              onChange={() => edit(d => { d.spread.days = days; })} />
            {days} days
          </label>)}
        </fieldset>}
      </Card>

      <Card title="Retakers" kind="pref" hint="Course units marked 'Retakers' on the Data page should not clash with the classes of the cohorts their retakers come from, so those students can attend both.">
        <div className="row">
          <Toggle checked={draft.retakers.enabled} onChange={(b) => edit((d) => (d.retakers.enabled = b))} label="Use this preference" />
          {draft.retakers.enabled && <Importance value={draft.retakers.weight} onChange={(w) => edit((d) => (d.retakers.weight = w))} />}
        </div>
      </Card>

      {err && <p className="error">{err.message}</p>}

      <button type="button" className="ghost" onClick={() => window.confirm("Restore the default scheduling rules?") && reset.mutate()}>
        Reset to defaults
      </button>
      </fieldset>
    </div>
  );
}
