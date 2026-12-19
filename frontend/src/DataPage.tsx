import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CourseEntry } from "./CourseEntry";
import { EntryForm, type Edit, type Resource } from "./EntryForm";
import { ImportTab } from "./ImportTab";
import { api, ORIGINAL_PALETTE, ROOM_TYPES, type Dataset, type Health, type Lecturer, type RoomType, type SessionSpec } from "./api";

type Tab = "sessions" | Resource;
type View = "entry" | "records" | "import" | "samples";

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** First original-palette colour not already used by a course in the same cohorts. */
function suggestColor(d: Dataset, cohorts: string[]): string {
  const used = new Set(d.sessions.filter((s) => s.cohorts.some((c) => cohorts.includes(c))).map((s) => s.color));
  return ORIGINAL_PALETTE.find((c) => !used.has(c)) ?? ORIGINAL_PALETTE[0];
}

/** Cohorts of the same programme in later years: the usual source of retakers. */
function suggestRetakers(courseCohorts: string[], all: string[]): string[] {
  const parse = (c: string) => { const m = /^(.*)-Y(\d+)$/.exec(c); return m ? { prog: m[1], year: Number(m[2]) } : null; };
  const minYear = new Map<string, number>();
  for (const c of courseCohorts) {
    const p = parse(c);
    if (p) minYear.set(p.prog, Math.min(minYear.get(p.prog) ?? 99, p.year));
  }
  const later = all.filter((c) => {
    const p = parse(c);
    return !courseCohorts.includes(c) && p && minYear.has(p.prog) && p.year > (minYear.get(p.prog) as number);
  });
  return later.length ? later : all.filter((c) => !courseCohorts.includes(c));
}

const newId = () => Math.random().toString(36).slice(2, 10);

/** Checks the screen can do instantly; the server re-checks everything. */
function localProblems(d: Dataset): string[] {
  const p: string[] = [];
  for (const s of d.sessions) {
    if (!/^[A-Za-z0-9]{2,12}$/.test(s.code)) p.push(`Course code "${s.code}" must be 2–12 letters or digits, with no spaces`);
    if (!s.name.trim()) p.push(`Course ${s.code} needs a name`);
    if (s.cohorts.length === 0) p.push(`${s.code} ${s.name}: pick at least one cohort`);
  }
  for (const l of d.lecturers) {
    if (!/^[A-Za-z0-9]{1,12}$/.test(l.id)) p.push(`Lecturer initials "${l.id}" must be 1–12 letters or digits`);
    if (!l.name.trim()) p.push(`Lecturer ${l.id} needs a name`);
  }
  for (const r of d.rooms) {
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(r.name)) p.push(`Room name "${r.name}" may only use letters, digits, - and _`);
  }
  if (d.cohorts.some((c) => !c.trim())) p.push("A cohort name is empty");
  for (const s of d.sessions) {
    if (s.required_hours != null && s.required_practical_hours != null && s.required_practical_hours > s.required_hours)
      p.push(`${s.code} ${s.name}: required practical hours (${s.required_practical_hours}) exceed the required total (${s.required_hours})`);
  }
  return [...new Set(p)];
}

interface CohortHours { cohort: string; total: number; practical: number; theory: number }

/** What each cohort actually gets from these sessions (a shared practical counts once per cohort). */
function cohortHours(sessions: SessionSpec[]): CohortHours[] {
  const m = new Map<string, CohortHours>();
  for (const s of sessions)
    for (const c of s.cohorts) {
      const r = m.get(c) ?? { cohort: c, total: 0, practical: 0, theory: 0 };
      r.total += s.hours;
      if (s.kind === "practical") r.practical += s.hours; else r.theory += s.hours;
      m.set(c, r);
    }
  return [...m.values()].sort((a, b) => a.cohort.localeCompare(b.cohort));
}

const numOrNull = (v: string, min: number, max: number): number | null => {
  if (v.trim() === "") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};

function Seg<T extends string>(props: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {props.options.map((o) => (
        <button key={o.id} type="button" className={props.value === o.id ? "on" : ""} onClick={() => props.onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function barClass(pct: number) {
  return pct > 100 ? "bad" : pct >= 90 ? "warn" : "ok";
}

function Capacity({ health, stale }: { health?: Health; stale: boolean }) {
  if (!health) return <section className="card cap"><p className="muted">{stale ? "Fix the highlighted problem to see capacity." : "Checking capacity…"}</p></section>;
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
              <span className={`pct ${barClass(r.pct)}`}>{r.demand}h of {r.capacity}h · {r.pct}%</span>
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

// ---------------------------------------------------------------- sessions
function SessionRow(props: {
  s: SessionSpec;
  lecturers: Lecturer[];
  cohorts: string[];
  edit: Edit;
  onDelete: () => void;
}) {
  const { s, lecturers, cohorts, edit } = props;
  const upd = (fn: (x: SessionSpec) => void) =>
    edit((d) => {
      const x = d.sessions.find((y) => y.id === s.id);
      if (x) fn(x);
    });
  const addable = lecturers.filter((l) => l.id !== s.lecturer && !s.assistants.includes(l.id));
  const nameOf = (id: string) => lecturers.find((l) => l.id === id)?.name ?? id;

  return (
    <div className="srow">
      <div className="f">
        <label>Type</label>
        <Seg value={s.kind} options={[{ id: "theory", label: "Theory" }, { id: "practical", label: "Practical" }]}
             onChange={(v) => upd((x) => (x.kind = v))} />
      </div>
      <div className="f">
        <label>Hours / week</label>
        <select value={s.hours} onChange={(e) => upd((x) => (x.hours = Number(e.target.value)))}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((h) => <option key={h} value={h}>{h} h</option>)}
        </select>
      </div>
      <div className="f">
        <label>Needs</label>
        <select value={s.room_type} onChange={(e) => upd((x) => (x.room_type = e.target.value as RoomType))}>
          {ROOM_TYPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </div>
      <div className="f grow2">
        <label>Lecturer</label>
        <select value={s.lecturer} onChange={(e) => upd((x) => (x.lecturer = e.target.value))}>
          {!lecturers.some((l) => l.id === s.lecturer) && <option value={s.lecturer}>{s.lecturer}</option>}
          {lecturers.map((l) => <option key={l.id} value={l.id}>{l.id} — {l.name}</option>)}
        </select>
      </div>
      <div className="f full">
        <label>Cohorts attending</label>
        <div className="chips">
          {cohorts.map((c) => (
            <button key={c} type="button" className={s.cohorts.includes(c) ? "chip on" : "chip"}
                    onClick={() => upd((x) => (x.cohorts = x.cohorts.includes(c) ? x.cohorts.filter((y) => y !== c) : [...x.cohorts, c]))}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className="f full">
        <label>Assisting <span className="muted">(shown on the timetable; not used to avoid clashes)</span></label>
        <div className="chips">
          {s.assistants.map((a) => (
            <button key={a} type="button" className="chip on" title={nameOf(a)} onClick={() => upd((x) => (x.assistants = x.assistants.filter((y) => y !== a)))}>
              {a} ✕
            </button>
          ))}
          <select value="" onChange={(e) => e.target.value && upd((x) => x.assistants.push(e.target.value))}>
            <option value="">+ add assistant</option>
            {addable.map((l) => <option key={l.id} value={l.id}>{l.id} — {l.name}</option>)}
          </select>
        </div>
      </div>
      <details className="f full adv" open={!!(s.elective_group || s.shared_with)}>
        <summary>Grouping: electives and shared practicals</summary>
        <div className="row">
          <div className="f grow2">
            <label>Elective group</label>
            <input list="elective-groups" placeholder="none" value={s.elective_group ?? ""}
                   onChange={(e) => upd((x) => { x.elective_group = e.target.value || null; if (e.target.value) x.shared_with = null; })} />
          </div>
          <div className="f grow2">
            <label>Shared practical</label>
            <input list="shared-links" placeholder="none" value={s.shared_with ?? ""}
                   onChange={(e) => upd((x) => { x.shared_with = e.target.value || null; if (e.target.value) x.elective_group = null; })} />
          </div>
        </div>
        <p className="hint">
          Sessions with the <b>same elective group</b> are alternatives held in one shared timeslot (students pick one).
          Exactly two sessions with the <b>same shared-practical name</b> are two cohorts sharing one lab.
        </p>
      </details>
      <button type="button" className="ghost danger del" onClick={props.onDelete}>Remove session</button>
    </div>
  );
}

function SessionsTab({ draft, edit, retakersOn }: { draft: Dataset; edit: Edit; retakersOn: boolean }) {
  const [search, setSearch] = useState("");
  const [cohort, setCohort] = useState("");
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; code: string; name: string; sessions: SessionSpec[] }>();
    for (const s of draft.sessions) {
      const g = map.get(s.code);
      if (g) g.sessions.push(s);
      else map.set(s.code, { key: s.id, code: s.code, name: s.name, sessions: [s] });
    }
    return [...map.values()];
  }, [draft.sessions]);

  const q = search.trim().toLowerCase();
  const visible = groups.filter(
    (g) =>
      (!cohort || g.sessions.some((s) => s.cohorts.includes(cohort))) &&
      (!q || g.code.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.sessions.some((s) => s.lecturer.toLowerCase().includes(q))),
  );

  const electiveGroups = [...new Set(draft.sessions.map((s) => s.elective_group).filter(Boolean))] as string[];
  const sharedLinks = [...new Set(draft.sessions.map((s) => s.shared_with).filter(Boolean))] as string[];

  const blank = (code: string, name: string, cohorts: string[], color: string): SessionSpec => ({
    id: newId(), code, name, kind: "theory", hours: 2, room_type: "lecture_room",
    lecturer: draft.lecturers[0]?.id ?? "", assistants: [], cohorts, elective_group: null, shared_with: null, color,
    retaker_cohorts: [], required_hours: null, required_practical_hours: null,
  });

  return (
    <>
      <datalist id="elective-groups">{electiveGroups.map((g) => <option key={g} value={g} />)}</datalist>
      <datalist id="shared-links">{sharedLinks.map((g) => <option key={g} value={g} />)}</datalist>

      <div className="row toolbar">
        <input className="grow" type="search" aria-label="Search courses" placeholder="Search course, code or lecturer…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Filter by cohort" value={cohort} onChange={(e) => setCohort(e.target.value)}>
          <option value="">All cohorts</option>
          {draft.cohorts.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {groups.length > 0 && visible.length === 0 && (
        <div className="row">
          <p className="muted">No courses match your filters.</p>
          <button type="button" onClick={() => { setSearch(""); setCohort(""); }}>Clear filters</button>
        </div>
      )}

      {visible.map((g) => {
        const ids = new Set(g.sessions.map((s) => s.id));
        const perCohort = cohortHours(g.sessions);
        const req = g.sessions.find((s) => s.required_hours != null)?.required_hours ?? null;
        const reqPrac = g.sessions.find((s) => s.required_practical_hours != null)?.required_practical_hours ?? null;
        const checked = req != null || reqPrac != null;
        const issues = perCohort.flatMap((r) => [
          ...(req != null && r.total !== req ? [`${r.cohort} gets ${r.total}h, needs ${req}h`] : []),
          ...(reqPrac != null && r.practical !== reqPrac ? [`${r.cohort} has ${r.practical}h of practical, needs ${reqPrac}h`] : []),
        ]);
        const agree = perCohort.length > 0 && perCohort.every((r) => r.total === perCohort[0].total && r.practical === perCohort[0].practical);
        const shapes = new Map<string, string[]>();
        for (const r of perCohort) {
          const k = `${r.total}h (${r.theory} theory + ${r.practical} practical)`;
          shapes.set(k, [...(shapes.get(k) ?? []), r.cohort]);
        }
        const setReq = (a: number | null, b: number | null) =>
          edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) { s.required_hours = a; s.required_practical_hours = b; } }));
        const groupColor = g.sessions.find((s) => s.color)?.color ?? "#d9d9d9";
        const retakerList = g.sessions[0].retaker_cohorts;
        const hasRetakers = g.sessions.some((s) => s.retaker_cohorts.length > 0);
        const ownCohorts = new Set(g.sessions.flatMap((s) => s.cohorts));
        const eligible = draft.cohorts.filter((c) => !ownCohorts.has(c));
        const setRetakers = (list: string[]) =>
          edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) s.retaker_cohorts = list.filter((c) => !s.cohorts.includes(c)); }));
        const setColor = (c: string) => edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) s.color = c; }));
        return (
          <section className="card" key={g.key}>
            <header className="coursehead">
              <input className="code" value={g.code} aria-label="Course code"
                     onChange={(e) => edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) s.code = e.target.value.trim(); }))} />
              <input className="grow" value={g.name} aria-label="Course name"
                     onChange={(e) => edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) s.name = e.target.value; }))} />
              <details className="colour">
                <summary title="Timetable colour"><span className="dot" style={{ background: groupColor }} /> Colour</summary>
                <div className="swatches">
                  {ORIGINAL_PALETTE.map((c) => (
                    <button key={c} type="button" className={c === groupColor ? "sw on" : "sw"} style={{ background: c }}
                            aria-label={`Use colour ${c}`} onClick={() => setColor(c)} />
                  ))}
                  <input type="color" value={groupColor} aria-label="Custom colour" onChange={(e) => setColor(e.target.value)} />
                </div>
              </details>
              <button type="button" className={hasRetakers ? "chip on" : "chip"} aria-pressed={hasRetakers}
                      title="Students from later years retake this course. Try to avoid clashes with their classes."
                      onClick={() => setRetakers(hasRetakers ? [] : suggestRetakers([...ownCohorts], draft.cohorts))}>
                {hasRetakers ? "Retakers ✓" : "Retakers"}
              </button>
              <span className="muted small">{g.sessions.length} session{g.sessions.length === 1 ? "" : "s"}</span>
            </header>

            <div className="hrs">
              <span className="muted small">Required per week</span>
              <input className="num" type="number" min={1} max={20} placeholder="–" aria-label="Required hours per week" value={req ?? ""}
                     onChange={(e) => setReq(numOrNull(e.target.value, 1, 20), reqPrac)} />
              <span className="muted small">h, of which practical</span>
              <input className="num" type="number" min={0} max={20} placeholder="any" aria-label="Required practical hours" value={reqPrac ?? ""}
                     onChange={(e) => setReq(req, numOrNull(e.target.value, 0, 20))} />
              <span className="muted small">h</span>
              {!checked && <span className="hbadge muted">Not checked</span>}
              {checked && issues.length === 0 && <span className="hbadge ok">✓ Hours match</span>}
              {checked && issues.length > 0 && <span className="hbadge bad">⚠ Hours don't match</span>}
              {!checked && agree && (
                <button type="button" className="ghost small" onClick={() => setReq(perCohort[0].total, perCohort[0].practical)}>
                  Check against current hours ({perCohort[0].total}h)
                </button>
              )}
            </div>
            <div className="hline small muted">
              {[...shapes.entries()].map(([k, cs]) => <span key={k}>{cs.join(", ")}: {k}</span>)}
            </div>
            {issues.map((m) => <div className="hissue" key={m}>{m}</div>)}

            {hasRetakers && (
              <div className="retrow">
                <span className="muted small">Students from these cohorts retake this course, so avoid clashing with their classes:</span>
                <div className="chips">
                  {eligible.map((c) => (
                    <button key={c} type="button" className={retakerList.includes(c) ? "chip on" : "chip"}
                            onClick={() => setRetakers(retakerList.includes(c) ? retakerList.filter((x) => x !== c) : [...retakerList, c])}>
                      {c}
                    </button>
                  ))}
                </div>
                {!retakersOn && <p className="note">The retaker preference is switched off on the Rules page, so this is ignored until you turn it on.</p>}
              </div>
            )}

            {g.sessions.map((s) => (
              <SessionRow key={s.id} s={s} lecturers={draft.lecturers} cohorts={draft.cohorts} edit={edit}
                          onDelete={() => edit((d) => (d.sessions = d.sessions.filter((x) => x.id !== s.id)))} />
            ))}

            <div className="row">
              <button type="button" className="ghost" onClick={() => {
                const first = g.sessions[0];
                edit((d) => { d.sessions.push({ ...blank(first.code, first.name, [...first.cohorts], first.color ?? suggestColor(d, first.cohorts)), lecturer: first.lecturer }); });
              }}>+ Add session</button>
              <span className="grow" />
              <button type="button" className="ghost danger" onClick={() => {
                if (window.confirm(`Remove ${g.code} ${g.name} and all ${g.sessions.length} of its sessions?`)) edit((d) => (d.sessions = d.sessions.filter((s) => !ids.has(s.id))));
              }}>Remove course</button>
            </div>
          </section>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- lecturers / rooms / cohorts
function LecturersTab({ draft, edit }: { draft: Dataset; edit: Edit }) {
  const use = useMemo(() => {
    const m = new Map<string, { hours: number; n: number }>();
    for (const s of draft.sessions) {
      const u = m.get(s.lecturer) ?? { hours: 0, n: 0 };
      m.set(s.lecturer, { hours: u.hours + s.hours, n: u.n + 1 });
    }
    return m;
  }, [draft.sessions]);
  const assisting = (lid: string) => draft.sessions.filter((s) => s.assistants.includes(lid)).length;

  return (
    <section className="card">
      <p className="hint">Initials are what the timetable shows. A lecturer who teaches or assists a session keeps their initials fixed; you can still edit their name.</p>
      <div className="table">
        <div className="trow th"><span>Initials</span><span>Full name</span><span>Teaches</span><span /></div>
        {draft.lecturers.map((l, i) => {
          const u = use.get(l.id);
          const locked = !!u || assisting(l.id) > 0;
          return (
            <div className="trow" key={i}>
              <input value={l.id} disabled={locked} title={locked ? "In use — change the sessions first" : ""}
                     onChange={(e) => edit((d) => (d.lecturers[i].id = e.target.value.trim()))} />
              <input value={l.name} onChange={(e) => edit((d) => (d.lecturers[i].name = e.target.value))} />
              <span className="muted">{u ? `${u.hours} h · ${u.n} session${u.n === 1 ? "" : "s"}` : assisting(l.id) ? "assists only" : "—"}</span>
              <button type="button" className="ghost danger" disabled={locked}
                      onClick={() => edit((d) => (d.lecturers = d.lecturers.filter((_, j) => j !== i)))}>Remove</button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function RoomsTab({ draft, edit }: { draft: Dataset; edit: Edit }) {
  return (
    <section className="card">
      <p className="hint">
        Sessions ask for a <b>type</b> of room, and the solver picks a free one of that type.
        Rooms blocked at certain times (used by another school) are set on the Rules page.
      </p>
      <div className="table">
        <div className="trow th rooms"><span>Room name</span><span>Type</span><span /></div>
        {draft.rooms.map((r, i) => (
          <div className="trow rooms" key={i}>
            <input value={r.name} onChange={(e) => edit((d) => (d.rooms[i].name = e.target.value.trim()))} />
            <select value={r.type} onChange={(e) => edit((d) => (d.rooms[i].type = e.target.value as RoomType))}>
              {ROOM_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <button type="button" className="ghost danger" onClick={() => edit((d) => (d.rooms = d.rooms.filter((_, j) => j !== i)))}>Remove</button>
          </div>
        ))}
      </div>
    </section>
  );
}

function CohortsTab({ draft, edit }: { draft: Dataset; edit: Edit }) {
  const count = (c: string) => draft.sessions.filter(s => s.cohorts.includes(c) || s.retaker_cohorts.includes(c)).length;
  return (
    <section className="card">
      <p className="hint">A cohort is a class that moves through the timetable together, for example ECE-Y3. Cohorts with sessions keep their name fixed.</p>
      <div className="table">
        <div className="trow th cohorts"><span>Cohort</span><span>Sessions</span><span /></div>
        {draft.cohorts.map((c, i) => {
          const n = count(c);
          return (
            <div className="trow cohorts" key={i}>
              <input value={c} disabled={n > 0} title={n > 0 ? "In use — change the sessions first" : ""}
                     onChange={(e) => edit((d) => (d.cohorts[i] = e.target.value.trim()))} />
              <span className="muted">{n}</span>
              <button type="button" className="ghost danger" disabled={n > 0}
                      onClick={() => edit((d) => (d.cohorts = d.cohorts.filter((_, j) => j !== i)))}>Remove</button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- page
export function DataPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const dsQ = useQuery({ queryKey: ["dataset"], queryFn: api.dataset });
  const rulesQ = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const [draft, setDraft] = useState<Dataset | null>(null);
  const [tab, setTab] = useState<Tab>("sessions");
  const [view, setView] = useState<View>("entry");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (dsQ.data && !draft) setDraft(structuredClone(dsQ.data));
  }, [dsQ.data, draft]);

  const debounced = useDebounced(draft, 450);
  const problems = useMemo(() => (draft ? localProblems(draft) : []), [draft]);
  const healthQ = useQuery({
    queryKey: ["health", JSON.stringify(debounced)],
    queryFn: () => api.health(debounced!),
    enabled: !!debounced && problems.length === 0,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });

  const afterSave = (d: Dataset) => {
    qc.setQueryData(["dataset"], d);
    qc.invalidateQueries({ queryKey: ["meta"] });
    qc.setQueryData(["schedule"], null); // the old timetable no longer matches the data
    setDraft(structuredClone(d));
  };
  const save = useMutation({ mutationFn: api.saveDataset, onSuccess: afterSave });

  const saveGo = useMutation({
    mutationFn: api.saveDataset,
    onSuccess: (d) => {
      afterSave(d);
      qc.setQueryData(["autorun"], true);
      navigate({ to: "/timetable" });
    },
  });

  if (!draft) return dsQ.isError
    ? <p role="alert">Couldn’t load timetable data. <button onClick={() => dsQ.refetch()}>Try again</button></p>
    : <p role="status" className="muted">Loading data…</p>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(dsQ.data);
  const edit: Edit = (fn) =>
    setDraft((d) => {
      const c = structuredClone(d!);
      fn(c);
      return c;
    });
  const err = save.error ?? saveGo.error;
  const blocked = problems.length > 0;
  const busy = save.isPending || saveGo.isPending;
  const sections = [
    { id: "sessions", label: "Courses", count: new Set(draft.sessions.map(s => s.code)).size },
    { id: "cohorts", label: "Cohorts", count: draft.cohorts.length },
    { id: "lecturers", label: "Lecturers", count: draft.lecturers.length },
    { id: "rooms", label: "Rooms", count: draft.rooms.length },
  ] as const;
  const views = [
    { id: "entry", label: "Data entry" },
    { id: "records", label: "Entered data" },
    { id: "samples", label: "Samples" },
    { id: "import", label: "Import / export" },
  ] as const;
  const replaceDraft = (data: Dataset) => {
    setDraft(structuredClone(data));
    setRevision(n => n + 1);
    setNotice("");
    save.reset();
    saveGo.reset();
  };
  const startNew = () => {
    if (!window.confirm("Start with empty forms? Unsaved entries will be cleared. Your saved data stays available until you save the new timetable.")) return;
    replaceDraft({ lecturers: [], rooms: [], cohorts: [], sessions: [] });
    setView("entry");
    setTab("sessions");
  };
  const active = sections.find(s => s.id === tab)!;
  const manual = view === "entry" || view === "records";

  return (
    <div className="page data-page">
      <div className="titlebar">
        <h2>Timetable data</h2>
        <button type="button" disabled={busy} onClick={startNew}>New timetable</button>
      </div>
      <nav className="tabs" aria-label="Data views">
        {views.map(v => (
          <button type="button" key={v.id} className={`${v.id}-view${view === v.id ? " on" : ""}`}
            aria-current={view === v.id ? "page" : undefined} disabled={busy}
            onClick={() => { setView(v.id); setNotice(""); }}>{v.label}</button>
        ))}
      </nav>
      {manual && (
        <div className="row section-switch">
          <nav className="seg" aria-label="Data categories">
            {sections.map(s => (
              <button type="button" key={s.id} className={tab === s.id ? "on" : ""} aria-pressed={tab === s.id}
                disabled={busy} onClick={() => { setTab(s.id); setNotice(""); }}>
                {s.label}{view === "records" && ` (${s.count})`}
              </button>
            ))}
          </nav>
          <span role="status" className="entry-notice">{notice}</span>
        </div>
      )}
      <fieldset className="data-editor" key={revision} disabled={busy} hidden={view !== "entry"}>
        <legend className="data-editor-legend">Add timetable data</legend>
        <div hidden={tab !== "sessions"}>
          <CourseEntry draft={draft} edit={edit} notify={setNotice} />
        </div>
        {(["cohorts", "lecturers", "rooms"] as const).map(section => (
          <section key={section} hidden={tab !== section} className="card">
            <EntryForm section={section} draft={draft} edit={edit} onAdded={value => setNotice(`${value} added`)} />
          </section>
        ))}
      </fieldset>
      {view === "records" && (
        <fieldset className="data-editor" disabled={busy}>
          <legend className="data-editor-legend">Edit entered data</legend>
          {active.count === 0 ? (
            <div className="card row">
              <span>No {active.label.toLowerCase()} added yet.</span>
              <button type="button" onClick={() => setView("entry")}>Go to data entry</button>
            </div>
          ) : (
            <>
              {tab === "sessions" && <SessionsTab draft={draft} edit={edit} retakersOn={rulesQ.data?.retakers.enabled ?? true} />}
              {tab === "lecturers" && <LecturersTab draft={draft} edit={edit} />}
              {tab === "rooms" && <RoomsTab draft={draft} edit={edit} />}
              {tab === "cohorts" && <CohortsTab draft={draft} edit={edit} />}
            </>
          )}
        </fieldset>
      )}
      {!manual && <ImportTab key={view} samplesOnly={view === "samples"} dirty={dirty} onChanged={replaceDraft} />}
      {manual && (
        <>
          {blocked && <div role="alert" className="error">{problems.map(p => <div key={p}>{p}</div>)}</div>}
          {err && <p role="alert" className="error">{err.message}</p>}
          {view === "records" && <details className="card data-review">
            <summary>Review capacity and teaching hours{!blocked && !!healthQ.data?.problems.length && " · Issues found"}</summary>
            {healthQ.isError ? <p role="alert" className="error">{healthQ.error.message}</p>
              : <Capacity health={blocked ? undefined : healthQ.data} stale={blocked} />}
          </details>}
          <div className="actions data-actions">
            <span role="status" className={dirty ? "dirty-pill" : "muted small"}>
              {busy ? "Saving…" : dirty ? "Unsaved changes" : "All changes saved"}
            </span>
            <span className="grow" />
            {dirty && <button type="button" disabled={busy} onClick={() => replaceDraft(dsQ.data!)}>Discard changes</button>}
            <button type="button" disabled={!dirty || blocked || busy} onClick={() => save.mutate(draft)}>Save changes</button>
            <button type="button" className="primary" disabled={!draft.sessions.length || blocked || busy}
              onClick={() => saveGo.mutate(draft)}>Save &amp; generate</button>
          </div>
        </>
      )}
    </div>
  );
}
