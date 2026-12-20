import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useDismissOutside } from "./Controls";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { flush } from "./Autosave";
import { Link, useNavigate } from "@tanstack/react-router";
import { api, DAYS, hh, ROOM_TYPES, type Health, type Lecturer, type RoomUtil, type Schedule, type SessionRow } from "./api";

function barClass(pct: number) {
  return pct > 100 ? "bad" : pct >= 90 ? "warn" : "ok";
}

function Capacity({ health }: { health: Health }) {
  const busiest = health.lecturers[0];
  return (
    <section className="cap">
      <header>
        <span className="muted small">{health.week_hours}h teaching week</span>
      </header>
      <div className="bars">
        {health.room_types.map((r) => (
          <div key={r.type} className="bar">
            <div className="barlabel">
              <span>{r.label} <span className="muted">({r.rooms})</span></span>
              <span className={`pct ${barClass(r.pct)}`}>{r.demand}h of {r.capacity}h ({r.pct}%)</span>
            </div>
            <div className="track2"><div className={`fill ${barClass(r.pct)}`} style={{ width: `${Math.min(r.pct, 100)}%` }} /></div>
          </div>
        ))}
      </div>
      {busiest && <p className="muted small">Busiest lecturer: {busiest.name} ({busiest.id}), {busiest.demand}h a week.</p>}
      {health.problems.map((p) => <p key={p} className="error">{p}</p>)}
      {health.warnings.map((p) => <p key={p} className="note">{p}</p>)}
    </section>
  );
}

const reviewKey = "timetable.lastCapacityReview";

function CapacityReview() {
  // Editing inputs invalidates the live schedule, but the last generated review is a snapshot.
  const { data: health } = useQuery<Health | null>({
    queryKey: [reviewKey], enabled: false, gcTime: Infinity,
    initialData: () => {
      try { return JSON.parse(sessionStorage.getItem(reviewKey) ?? "null"); }
      catch { return null; }
    },
  });
  return (
    <details className="card data-review">
      <summary>Review capacity and teaching hours{!!health?.problems.length && " (issues found)"}</summary>
      {health ? <Capacity health={health} /> : <p className="muted">No timetable has been generated yet.</p>}
    </details>
  );
}

type ViewMode = "cohort" | "lecturer" | "room" | "venues";

interface Block {
  key: string;
  day: number;
  start: number;
  end: number;
  items: SessionRow[];
}

function blocksFor(sessions: SessionRow[], mode: "cohort" | "lecturer" | "room", target: string): Block[] {
  const map = new Map<string, Block>();
  for (const s of sessions) {
    const match =
      mode === "cohort"
        ? s.cohorts.includes(target)
        : mode === "lecturer"
          ? s.lecturer === target || s.co_lecturers?.includes(target) || s.assistants.includes(target)
          : s.room === target;
    if (!match) continue;
    // Options in the same elective slot share one block in cohort view; otherwise each session is its own block.
    const key = mode === "cohort" && s.slot ? `${s.slot}` : `${s.sid}-${s.day}-${s.start}`;
    const b = map.get(key);
    if (b) b.items.push(s);
    else map.set(key, { key, day: DAYS.indexOf(s.day), start: s.start, end: s.end, items: [s] });
  }
  return [...map.values()];
}

// A co-lecturer or assistant can appear on overlapping bookings. Give
// each simultaneous booking its own row so every detail remains reachable.
function layoutWeek(blocks: Block[]) {
  let next = 2;
  const positions = new Map<string, number>();
  const days = DAYS.map((_, day) => {
    const ends: number[] = [];
    for (const block of blocks.filter(b => b.day === day).sort((a, b) => a.start - b.start)) {
      const free = ends.findIndex(end => end <= block.start);
      const lane = free < 0 ? ends.length : free;
      ends[lane] = block.end;
      positions.set(block.key, next + lane);
    }
    const count = Math.max(1, ends.length);
    const span = `${next} / span ${count}`;
    next += count;
    return span;
  });
  return { days, positions, count: next - 2 };
}

function Grid({
  data,
  mode,
  target,
  title,
  selectedKey,
  onSelect,
}: {
  data: Schedule;
  mode: "cohort" | "lecturer" | "room";
  target: string;
  title: string;
  selectedKey: string | null;
  onSelect: (b: Block) => void;
}) {
  const [h0, h1] = data.hours ?? [8, 17];
  const cols = h1 - h0;
  const blocks = useMemo(() => blocksFor(data.sessions, mode, target), [data.sessions, mode, target]);
  const layout = useMemo(() => layoutWeek(blocks), [blocks]);
  const lunch = data.lunch;
  const showLunch = lunch?.enabled && lunch.start >= h0 && lunch.start < h1;
  const totalHours = useMemo(() => blocks.reduce((acc, b) => acc + (b.end - b.start), 0), [blocks]);

  return (
    <section className="grid-sheet" aria-label={title}>
      <div className="grid-sheet-head">
        <h3>{title}</h3>
        <span className="muted small mono">
          <span>{blocks.length} {blocks.length === 1 ? "slot" : "slots"}</span> <span>({totalHours} h/week)</span>
        </span>
        {mode === "cohort" && target && <div className="row cohort-downloads">
          <a className="btn" download href={`/api/export.xlsx?cohort=${encodeURIComponent(target)}`}
            aria-label={`Download ${target} timetable as Excel`}>Excel</a>
          <a className="btn" download href={`/api/export.pdf?cohort=${encodeURIComponent(target)}`}
            aria-label={`Download ${target} timetable as PDF`}>PDF</a>
        </div>}
      </div>
      <div className="gridwrap">
        <div className="grid" style={{ gridTemplateRows: `36px repeat(${layout.count}, minmax(96px, auto))`, gridTemplateColumns: `56px repeat(${cols}, minmax(82px, 1fr))` }}>
          <div className="hd" style={{ gridRow: 1, gridColumn: 1 }} />
          {Array.from({ length: cols }, (_, i) => (
            <div className="hd" key={i} style={{ gridRow: 1, gridColumn: i + 2 }}>
              {hh(h0 + i)}
            </div>
          ))}
          {DAYS.map((d, r) => (
            <div className="day" key={d} style={{ gridRow: layout.days[r], gridColumn: 1 }}>
              {d}
            </div>
          ))}
          {DAYS.flatMap((d, r) =>
            Array.from({ length: cols }, (_, i) => (
              <div className="cell" key={`${d}${i}`} style={{ gridRow: layout.days[r], gridColumn: i + 2 }} />
            )),
          )}
          {showLunch && lunch && (
            <div
              className="lunch"
              style={{
                gridRow: `2 / span ${layout.count}`,
                gridColumn: `${lunch.start - h0 + 2} / span ${Math.min(lunch.end, h1) - lunch.start}`,
              }}
            >
              LUNCH
            </div>
          )}
          {blocks.map((b) => {
            const many = b.items.length > 1;
            const first = b.items[0];
            const isSelected = selectedKey === b.key;
            const blockStyle = {
              gridRow: layout.positions.get(b.key),
              gridColumn: `${b.start - h0 + 2} / span ${b.end - b.start}`,
              "--block-color": first.color,
            } as CSSProperties;

            return (
              <button
                key={b.key}
                type="button"
                className={`sblock${many ? " elective" : ""}${isSelected ? " selected" : ""}`}
                style={blockStyle}
                onClick={() => onSelect(b)}
                aria-pressed={isSelected}
              >
                {many ? (
                  <>
                    <span className="sblock-head">
                      <span className="sblock-code">Elective ({b.items.length})</span>
                      <span className="sblock-kind">Choose one</span>
                    </span>
                    {b.items.map((s) => (
                      <span className="sblock-meta" key={s.sid}>
                        {s.code} {s.name} ({s.room})
                      </span>
                    ))}
                  </>
                ) : (
                  <>
                    <span className="sblock-head">
                      <span className="sblock-code">{first.code}</span>
                      <span className="sblock-kind">{first.kind === "practical" ? "Lab" : "Lecture"}</span>
                    </span>
                    <span className="sblock-name">{first.name}</span>
                    <span className="sblock-meta">
                      {mode === "room" ? first.cohorts.join(", ") : first.room}
                      <br />
                      {mode === "lecturer" ? `${first.lecturer === target ? "Primary" : first.co_lecturers?.includes(target) ? "Co-lecturer" : "Assistant"}: ${first.cohorts.join(", ")}` : [first.lecturer, first.co_lecturers?.length && `Co: ${first.co_lecturers.join(", ")}`, first.assistants.length && `TA: ${first.assistants.join(", ")}`].filter(Boolean).join("; ")}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function SessionInspector({
  block,
  lecturers,
  onClose,
}: {
  block: Block;
  lecturers: Lecturer[];
  onClose: () => void;
}) {
  const nameOf = (id: string) => {
    const found = lecturers.find((l) => l.id === id);
    return found ? `${found.name} (${found.id})` : id;
  };
  useDismissOutside(".inspector", (_, escape) => {
    if (escape) document.querySelector<HTMLElement>(".sblock.selected")?.focus();
    onClose();
  }, ".sblock");
  const first = block.items[0];
  const dayLabel = DAYS[block.day] ?? first.day;
  const timeRange = `${hh(block.start)}–${hh(block.end)}`;

  return (
    <aside
      className="inspector"
      aria-label="Selected session details"
      style={{ "--block-color": first.color } as CSSProperties}
    >
      <div className="inspector-head">
        <div>
          <h3>
            {block.items.length > 1
              ? `Elective slot on ${dayLabel} ${timeRange}`
              : `${first.code} — ${first.name}`}
          </h3>
          <span className="muted small mono">
            {dayLabel} {timeRange} ({block.end - block.start}h)
          </span>
        </div>
        <button type="button" className="ghost small inspector-close" onClick={onClose}>
          Close
        </button>
      </div>
      {block.items.map((s) => (
        <dl className="inspector-dl" key={s.sid} style={block.items.length > 1 ? { paddingTop: 10, borderTop: "1px solid var(--color-rule)" } : undefined}>
          {block.items.length > 1 && (
            <div>
              <dt>Course unit</dt>
              <dd>
                <span className="mono">{s.code}</span> — {s.name}
              </dd>
            </div>
          )}
          <div>
            <dt>Type</dt>
            <dd>{s.kind === "practical" ? "Practical / Lab" : "Theory / Lecture"}</dd>
          </div>
          <div>
            <dt>Venue</dt>
            <dd>{s.room}</dd>
          </div>
          <div>
            <dt>Primary lecturer</dt>
            <dd>{nameOf(s.lecturer)}</dd>
          </div>
          {!!s.co_lecturers?.length && (
            <div>
              <dt>Co-lecturers</dt>
              <dd>{s.co_lecturers.map(nameOf).join(", ")}</dd>
            </div>
          )}
          {s.assistants.length > 0 && (
            <div>
              <dt>Teaching assistants</dt>
              <dd>{s.assistants.map(nameOf).join(", ")}</dd>
            </div>
          )}
          <div>
            <dt>Cohorts</dt>
            <dd className="mono">{s.cohorts.join(", ")}</dd>
          </div>
        </dl>
      ))}
    </aside>
  );
}

const loadClass = (pct: number) => (pct >= 100 ? "bad" : pct >= 85 ? "warn" : "ok");

function LoadBar({ pct }: { pct: number }) {
  return (
    <div className="track2">
      <div className={`fill ${loadClass(pct)}`} style={{ width: `${Math.min(pct, 100)}%` }} />
    </div>
  );
}

function HourMap({ u, h0 }: { u: RoomUtil; h0: number }) {
  const cols = u.cells[DAYS[0]]?.length ?? 0;
  return (
    <div className="hmwrap">
      <div className="hm" style={{ gridTemplateColumns: `40px repeat(${cols}, minmax(18px, 1fr))` }}>
        <span />
        {Array.from({ length: cols }, (_, i) => (
          <span className="hmh" key={i}>
            {h0 + i}
          </span>
        ))}
        {DAYS.map((d) => (
          <div className="hmrow" key={d}>
            <span className="hmd">{d}</span>
            {u.cells[d].map((state, i) => (
              <span key={i} className={`hc ${state}`} title={`${d} ${hh(h0 + i)}: ${state}`} />
            ))}
          </div>
        ))}
      </div>
      <p className="legend small muted">
        <span className="hc booked" /> booked <span className="hc free" /> free{" "}
        <span className="hc blocked" /> not ours (blocked) <span className="hc lunch" /> lunch
      </p>
    </div>
  );
}

function VenueLoad({ data }: { data: Schedule }) {
  const util = data.utilization ?? [];
  const h0 = data.hours?.[0] ?? 8;
  const groups = ROOM_TYPES.map((t) => {
    const rooms = util.filter((u) => u.type === t.id);
    const booked = rooms.reduce((a, u) => a + u.booked, 0);
    const available = rooms.reduce((a, u) => a + u.available, 0);
    return { ...t, rooms, booked, available, pct: available ? Math.round((100 * booked) / available) : 0 };
  }).filter((g) => g.rooms.length > 0);

  return (
    <section className="card">
      <header>
        <h3>Venue load</h3>
        <span className="muted small">Measured from this timetable</span>
      </header>
      <p className="hint">
        Hours booked out of the hours each room could be used (teaching hours, minus lunch, minus times another school
        has it). Rooms of one type are interchangeable, so judge capacity by the <b>type total</b>; open a room for its
        hour-by-hour map.
      </p>
      {groups.map((g) => (
        <div className="vgroup" key={g.id}>
          <div className="barlabel vhead">
            <b>
              {g.label}s <span className="muted">({g.rooms.length})</span>
            </b>
            <span className={`pct ${loadClass(g.pct)}`}>
              {g.booked}h of {g.available}h ({g.pct}%)
            </span>
          </div>
          <LoadBar pct={g.pct} />
          {g.rooms.map((u) => (
            <details className="vroom" key={u.name}>
              <summary>
                <span className="vname">{u.name}</span>
                <span className="vbar">
                  <LoadBar pct={u.pct} />
                </span>
                <span className={`pct ${loadClass(u.pct)}`}>
                  {u.booked}h of {u.available}h ({u.pct}%)
                </span>
                {u.pct >= 85 && <span className="tag warn">tight</span>}
                {u.pct < 25 && <span className="tag">barely used</span>}
              </summary>
              <p className="small muted">
                {u.sessions} session{u.sessions === 1 ? "" : "s"}<br />Busiest day {u.busiest_day.day} (
                {u.busiest_day.booked}h)<div className="daily-hours">{u.by_day.map(d => <span key={d.day}>{d.day} {d.booked}/{d.available}h</span>)}</div>
              </p>
              <HourMap u={u} h0={h0} />
            </details>
          ))}
        </div>
      ))}
    </section>
  );
}

function Check({ label, problems }: { label: string; problems?: string[] }) {
  const ok = !problems || problems.length === 0;
  return (
    <li className={ok ? "ok" : "bad"}>
      <span>{ok ? "✓" : "✗"}</span> {label}
      {!ok && <ul>{problems!.map((p) => <li key={p}>{p}</li>)}</ul>}
    </li>
  );
}

export function TimetablePage() {
  const qc = useQueryClient();
  const rulesQ = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const metaQ = useQuery({ queryKey: ["meta"], queryFn: api.meta });
  const { data: schedule } = useQuery<Schedule | null>({
    queryKey: ["schedule"],
    queryFn: () => null,
    enabled: false,
    initialData: null,
    staleTime: Infinity,
  });
  const navigate = useNavigate();
  const gen = useMutation({
    mutationFn: async (seconds: number) => {
      if (!await flush(qc)) throw new Error("Resolve the save error before generating.");
      const data = qc.getQueryData(["dataset"]);
      const rules = qc.getQueryData(["rules"]);
      const result = await api.generate(seconds);
      if (data !== qc.getQueryData(["dataset"]) || rules !== qc.getQueryData(["rules"])) {
        throw new Error("Inputs changed. Generate again to use the latest changes.");
      }
      return result;
    },
    onSuccess: (d) => {
      qc.setQueryData(["schedule"], d);
      if (d.sessions.length && d.health) {
        qc.setQueryData([reviewKey], d.health);
        try { sessionStorage.setItem(reviewKey, JSON.stringify(d.health)); }
        catch { /* The query cache still retains the review during navigation. */ }
      }
      if (d.diagnostics?.length) navigate({ to: "/diagnostics" });
      setSelectedBlock(null);
    },
  });
  const [cohort, setCohort] = useState<string>("");
  const [lecturer, setLecturer] = useState<string>("");
  const [room, setRoom] = useState<string>("");
  const [view, setView] = useState<ViewMode>("cohort");
  const [selectedBlock, setSelectedBlock] = useState<Block | null>(null);
  const started = useRef(false);


  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (qc.getQueryData(["autorun"])) {
      const seconds = qc.getQueryData(["autorun"]) === 60 ? 60 : 20;
      qc.setQueryData(["autorun"], false);
      gen.mutate(seconds);
    }
  }, [qc, gen]);

  const cohorts = schedule?.cohorts ?? [];
  const activeCohort = cohorts.includes(cohort) ? cohort : cohorts[0] ?? "";

  const lecturersInSchedule = useMemo(() => {
    if (!schedule || !schedule.sessions.length) return [];
    const ids = new Set<string>();
    for (const s of schedule.sessions) {
      ids.add(s.lecturer);
      for (const a of [...s.co_lecturers ?? [], ...s.assistants]) ids.add(a);
    }
    const metaLecturers = metaQ.data?.lecturers ?? [];
    return [...ids]
      .map((id) => {
        const found = metaLecturers.find((l) => l.id === id);
        return { id, name: found ? `${found.name} (${id})` : id };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [schedule, metaQ.data]);

  const activeLecturer = lecturersInSchedule.some((l) => l.id === lecturer)
    ? lecturer
    : lecturersInSchedule[0]?.id ?? "";

  const roomsInSchedule = useMemo(() => {
    if (!schedule || !schedule.sessions.length) return [];
    return [...new Set(schedule.sessions.map((s) => s.room))].sort((a, b) => a.localeCompare(b));
  }, [schedule]);

  const activeRoom = roomsInSchedule.includes(room) ? room : roomsInSchedule[0] ?? "";

  const r = schedule?.report;
  const allOk =
    schedule &&
    schedule.sessions.length > 0 &&
    Object.values(schedule.checks).every((p) => !p || p.length === 0);

  const switchView = (next: ViewMode) => {
    setView(next);
    setSelectedBlock(null);
  };

  return (
    <div className="page">
      <div className="titlebar">
        <div>
          <h2>Timetable</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Weekly schedule across cohorts, lecturers, and rooms
          </p>
        </div>
        <div className="titlebar-actions">
          {schedule && schedule.sessions.length > 0 && (
            <>
              <button type="button" onClick={() => window.print()}>
                Print sheet
              </button>
              <a className="btn" href="/api/export.xlsx">
                All cohorts (Excel)
              </a>
            </>
          )}
          <button
            type="button"
            className="primary"
            disabled={gen.isPending || !rulesQ.data}
            onClick={() => gen.mutate(20)}
          >
            {gen.isPending ? "Solving…" : schedule ? "Generate again" : "Generate timetable"}
          </button>
        </div>
      </div>

      <CapacityReview />

      {gen.error && <p className="error">{gen.error.message}</p>}

      {!schedule && !gen.isPending && (
        <section className="empty-workbench">
          <h3>Ready to build the weekly timetable</h3>
          <p>
            The solver schedules every cohort, lecturer, and shared practical simultaneously across lecture rooms,
            technical labs, and computer labs while respecting operating hours, lunch breaks, and external room blocks.
          </p>
          <div className="row">
            <button type="button" className="primary" disabled={!rulesQ.data} onClick={() => gen.mutate(20)}>
              Generate timetable
            </button>
            <Link to="/" className="btn">
              Review course units &amp; data
            </Link>
            <Link to="/rules" className="btn">
              Review rules
            </Link>
          </div>
        </section>
      )}

      {schedule && !schedule.sessions.length && !gen.isPending && (
        <div className="banner bad">
          <b>Timetable unavailable</b>
          <ul>{schedule.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          <Link to="/diagnostics">Review causes and fixes</Link>
        </div>
      )}

      {schedule && schedule.sessions.length > 0 && (
        <>
          <div className={`banner ${allOk ? "good" : "bad"}`}>
            {allOk
              ? "Timetable built. Every always-enforced rule was independently re-checked and passed."
              : "Timetable built, but a re-check found problems:"}
          </div>

          <div className="checks-grid">
            <ul className="checks">
              <Check label="No primary lecturer, room or cohort is double-booked" problems={schedule.checks.conflicts} />
              <Check label="Split practicals follow the technical lab rule" problems={schedule.checks.split_practicals} />
              <Check label="Teaching hours, lunch and blocked rooms respected" problems={schedule.checks.rules} />
            </ul>
            <ul className="prefs">
              {r?.math_sessions_total ? (
                <li>
                  Maths in preferred window:{" "}
                  <span className="mono">
                    {r.math_sessions_total - (r.math_violations ?? 0)} / {r.math_sessions_total}
                  </span>{" "}
                  sessions
                </li>
              ) : null}
              {r?.spread_pairs_total ? (
                <li>
                  {r.spread_days ? `Sessions meeting the ${r.spread_days}-day preference` : "Sessions spread across days"}:{" "}
                  <span className="mono">
                    {r.spread_pairs_total - (r.spread_violations ?? 0)} / {r.spread_pairs_total}
                  </span>{" "}
                  pairs{r.spread_fallbacks ? ` (${r.spread_fallbacks} used the 2-day fallback)` : ""}
                </li>
              ) : null}
              {r?.retaker_pairs_total ? (
                <li>
                  Retaker clashes avoided:{" "}
                  <span className="mono">
                    {r.retaker_pairs_total - (r.retaker_overlaps ?? 0)} / {r.retaker_pairs_total}
                  </span>{" "}
                  possible
                </li>
              ) : null}
            </ul>
          </div>

          {(schedule.retaker_clashes?.length ?? 0) > 0 && (
            <details className="retclash">
              <summary>{schedule.retaker_clashes!.length} remaining retaker clashes (details)</summary>
              <ul>{schedule.retaker_clashes!.map((c) => <li key={c}>{c}</li>)}</ul>
            </details>
          )}

          <div className="explorer-bar">
            <div className="seg viewseg" role="tablist" aria-label="Schedule view">
              <button type="button" role="tab" className={view === "cohort" ? "on" : ""} onClick={() => switchView("cohort")}>
                By cohort
              </button>
              <button
                type="button"
                role="tab"
                className={view === "lecturer" ? "on" : ""}
                onClick={() => switchView("lecturer")}
              >
                By lecturer
              </button>
              <button type="button" role="tab" className={view === "room" ? "on" : ""} onClick={() => switchView("room")}>
                By room
              </button>
              <button
                type="button"
                role="tab"
                className={view === "venues" ? "on" : ""}
                onClick={() => switchView("venues")}
              >
                Venue load
              </button>
            </div>
            {view !== "venues" && (
              <span className="muted small">Click any session block to inspect full details.</span>
            )}
          </div>

          {view === "venues" && <VenueLoad data={schedule} />}

          {view === "cohort" && (
            <>
              <div className="tabs" role="tablist" aria-label="Cohorts">
                {cohorts.map((c) => (
                  <button
                    key={c}
                    role="tab"
                    type="button"
                    className={c === activeCohort ? "on" : ""}
                    onClick={() => {
                      setCohort(c);
                      setSelectedBlock(null);
                    }}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <Grid
                data={schedule}
                mode="cohort"
                target={activeCohort}
                title={`${activeCohort} weekly timetable`}
                selectedKey={selectedBlock?.key ?? null}
                onSelect={(b) => setSelectedBlock((cur) => (cur?.key === b.key ? null : b))}
              />
            </>
          )}

          {view === "lecturer" && (
            <>
              <div className="entity-picker">
                <label htmlFor="lecturer-select">Lecturer</label>
                <select
                  id="lecturer-select"
                  value={activeLecturer}
                  onChange={(e) => {
                    setLecturer(e.target.value);
                    setSelectedBlock(null);
                  }}
                >
                  {lecturersInSchedule.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <Grid
                data={schedule}
                mode="lecturer"
                target={activeLecturer}
                title={`${lecturersInSchedule.find((l) => l.id === activeLecturer)?.name ?? activeLecturer} teaching schedule`}
                selectedKey={selectedBlock?.key ?? null}
                onSelect={(b) => setSelectedBlock((cur) => (cur?.key === b.key ? null : b))}
              />
            </>
          )}

          {view === "room" && (
            <>
              <div className="entity-picker">
                <label htmlFor="room-select">Venue / Room</label>
                <select
                  id="room-select"
                  value={activeRoom}
                  onChange={(e) => {
                    setRoom(e.target.value);
                    setSelectedBlock(null);
                  }}
                >
                  {roomsInSchedule.map((rm) => (
                    <option key={rm} value={rm}>
                      {rm}
                    </option>
                  ))}
                </select>
              </div>
              <Grid
                data={schedule}
                mode="room"
                target={activeRoom}
                title={`${activeRoom} room bookings`}
                selectedKey={selectedBlock?.key ?? null}
                onSelect={(b) => setSelectedBlock((cur) => (cur?.key === b.key ? null : b))}
              />
            </>
          )}

          {view !== "venues" && selectedBlock && (
            <SessionInspector
              block={selectedBlock}
              lecturers={metaQ.data?.lecturers ?? []}
              onClose={() => setSelectedBlock(null)}
            />
          )}
        </>
      )}
    </div>
  );
}
