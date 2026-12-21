import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsMutating } from "@tanstack/react-query";
import { clearEntryDrafts, GenerateButton, queueSave, usePending } from "./Autosave";
import { DeleteResource } from "./DeleteResource";
import { useDismissOutside } from "./Controls";
import type { Rules } from "./api";
import { TeachingTeam } from "./TeachingTeam";
import { commonWindow, TimeWindow, timeWindowError } from "./TimeWindow";
import { canSplit, groupError, SessionGroups, SplitPractical, LabAssignment } from "./SessionGroups";
import { WeeklyHours, cohortHours, compareHours, requirementErrors } from "./WeeklyHours";
import { CourseEntry } from "./CourseEntry";
import { RetakerCohorts } from "./RetakerCohorts";
import { EntryForm, type Edit, type Resource } from "./EntryForm";
import { ImportTab } from "./ImportTab";
import { api, ORIGINAL_PALETTE, ROOM_TYPES, type Dataset, type RoomType, type SessionSpec } from "./api";

type Tab = "sessions" | Resource;
type View = "entry" | "records" | "import" | "samples";

/** First original-palette colour not already used by a course in the same cohorts. */
function suggestColor(d: Dataset, cohorts: string[]): string {
  const used = new Set(d.sessions.filter((s) => s.cohorts.some((c) => cohorts.includes(c))).map((s) => s.color));
  return ORIGINAL_PALETTE.find((c) => !used.has(c)) ?? ORIGINAL_PALETTE[0];
}

// A Course Unit can connect separate elective groups for lectures and practicals.
function syncElectiveColours(previous: SessionSpec[], sessions: SessionSpec[]) {
  const before = new Map(previous.map(s => [s.id, s]));
  const groups = new Map<string, SessionSpec[]>();
  const byCode = new Map<string, SessionSpec[]>();
  for (const s of sessions) {
    if (!byCode.has(s.code)) byCode.set(s.code, []);
    byCode.get(s.code)!.push(s);
    if (!s.elective_group || !s.cohorts.length) continue;
    const key = JSON.stringify([s.elective_group, [...s.cohorts].sort()]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  const links = new Map<string, Set<string>>();
  for (const group of groups.values()) {
    const first = group[0].code;
    for (const { code } of group) {
      if (!links.has(code)) links.set(code, new Set());
      links.get(first)!.add(code);
      links.get(code)!.add(first);
    }
  }
  const seen = new Set<string>();
  for (const code of links.keys()) {
    if (seen.has(code)) continue;
    const codes = new Set([code]);
    for (const member of codes) {
      seen.add(member);
      links.get(member)?.forEach(other => codes.add(other));
    }
    const rows = [...codes].flatMap(c => byCode.get(c)!);
    // An explicit selection wins. A new option inherits the existing group's colour.
    const chosen = rows.find(s => s.color && before.has(s.id) && before.get(s.id)?.color !== s.color)
      ?? rows.find(s => s.color && s.elective_group && before.get(s.id)?.elective_group === s.elective_group)
      ?? rows.find(s => s.color);
    if (chosen) for (const row of rows) row.color = chosen.color;
  }
}

const newId = () => Math.random().toString(36).slice(2, 10);

/** Checks the screen can do instantly; the server re-checks everything. */
function localProblems(d: Dataset): string[] {
  const p: string[] = [];
  for (const s of d.sessions) {
    if (!/^[A-Za-z0-9]{2,12}$/.test(s.code)) p.push(`Course unit code "${s.code}" must be 2–12 letters or digits, with no spaces`);
    if (!s.name.trim()) p.push(`Course unit ${s.code} needs a name`);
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
    if ((s.required_hours ?? 0) > 20 || (s.required_practical_hours ?? 0) > 20)
      p.push(`${s.code} weekly requirements must be between 0 and 20.`);
    if (s.required_hours != null && s.required_practical_hours != null && s.required_practical_hours > s.required_hours)
      p.push(`${s.code} ${s.name}: required practical hours (${s.required_practical_hours}) exceed the required total (${s.required_hours})`);
  }
  return [...new Set(p)];
}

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

// ---------------------------------------------------------------- sessions
function SessionRow(props: {
  rules?: Rules;
  s: SessionSpec;
  draft: Dataset;
  edit: Edit;
  onDelete: () => void;
}) {
  const { s, draft, edit } = props;
  const { cohorts } = draft;
  const linked = s.shared_with ? draft.sessions.filter(row => row.shared_with === s.shared_with) : [];
  const partner = linked.length === 2 && linked[0] === s ? linked[1] : null;
  // Older split practicals were saved as two rows. Only combine matching bookings.
  const compatible = partner && s.kind === 'practical' && s.room_type === 'technical_lab' &&
    !groupError(s, draft.sessions) && s.cohorts.length && partner.cohorts.length &&
    (Object.keys(s) as (keyof SessionSpec)[]).every(key => key === 'id' || key === 'cohorts' ||
      JSON.stringify(s[key]) === JSON.stringify(partner[key]));
  const upd = (fn: (x: SessionSpec) => void) =>
    edit((d) => {
      const x = d.sessions.find((y) => y.id === s.id);
      if (!x) return;
      fn(x);
      if (x.room_type !== 'technical_lab') x.required_lab = null;
      if (!canSplit(x)) x.split_by_cohort = false;
    });

  return (
    <div className="srow" id={"session-" + s.id}>
      <div className="f">
        <label>Type</label>
        <Seg value={s.kind} options={[{ id: "theory", label: "Theory" }, { id: "practical", label: "Practical" }]}
             onChange={(v) => upd((x) => (x.kind = v))} />
      </div>
      <div className="f">
        <label>Hours / week</label>
        <select aria-label="Session hours per week" value={s.hours} onChange={(e) => upd((x) => (x.hours = Number(e.target.value)))}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((h) => <option key={h} value={h}>{h} h</option>)}
        </select>
      </div>
      <div className="f">
        <label>Needs</label>
        <select aria-label="Required room type" value={s.room_type} onChange={(e) => upd((x) => (x.room_type = e.target.value as RoomType))}>
          {ROOM_TYPES.map((r) => <option key={r.id} value={r.id} disabled={!draft.rooms.some(room => room.type === r.id)}>{r.label}</option>)}
        </select>
      </div>
      <div className="f full">
        <label>Cohorts attending {s.kind === "practical" && s.cohorts.length > 1 && (s.split_by_cohort ? "(separately)" : "(together)")}</label>
        <div className="chips" role="group" aria-label="Cohorts attending" aria-invalid={!s.cohorts.length} tabIndex={-1}>
          {cohorts.map((c) => (
            <button key={c} type="button" aria-pressed={s.cohorts.includes(c)} className={s.cohorts.includes(c) ? "chip on" : "chip"}
                    onClick={() => edit(d => {
                      const x = d.sessions.find(row => row.id === s.id)!;
                      if (x.cohorts.includes(c)) x.cohorts = x.cohorts.filter(other => other !== c);
                      else {
                        x.cohorts.push(c);
                        for (const row of d.sessions) if (row.code === x.code) row.retaker_cohorts = row.retaker_cohorts.filter(other => other !== c);
                      }
                      if (!canSplit(x)) x.split_by_cohort = false;
                    })}>
              {c}
            </button>
          ))}
        </div>
      </div>
      {!s.cohorts.length && <span className="field-error full">Select at least one cohort.</span>}
      {s.room_type === 'technical_lab' && <LabAssignment rooms={draft.rooms} value={s.required_lab} change={lab => edit(d => {
        for (const row of d.sessions) {
          if (row.id === s.id || (s.shared_with && row.shared_with === s.shared_with)) row.required_lab = lab;
        }
      })} />}
      <TimeWindow row={s} rules={props.rules} rows={draft.sessions.filter(row => row.code === s.code)} change={(value, all) =>
        edit(d => d.sessions.forEach(row => {
          if (all ? row.code === s.code : row.id === s.id) row.time_window = value;
        }))} />
      <SplitPractical row={s} change={value => upd(x => { x.split_by_cohort = value; })} />
      {partner && <div className="row full">
        {compatible ? <>
          <button type="button" onClick={() => edit(d => {
            const first = d.sessions.find(row => row.id === s.id)!;
            first.cohorts.push(...partner.cohorts);
            first.shared_with = null;
            first.split_by_cohort = false;
            d.sessions = d.sessions.filter(row => row.id !== partner.id);
          })}>Share one lab session</button>
          <span className="small muted">Combine {[...s.cohorts, ...partner.cohorts].join(', ')} into one {s.hours} h practical.</span>
        </> : <span className="small muted">To share one lab session, match the linked bookings’ hours, staff and other settings first.</span>}
      </div>}
      <TeachingTeam draft={draft} team={s} edit={edit} sessionId={s.id} change={team => upd(x => Object.assign(x, team))} />
      <SessionGroups row={s} change={values => upd(x => Object.assign(x, values))} error={groupError(s, draft.sessions)} />
      <button type="button" className="ghost danger del" onClick={() => {
        if (window.confirm(`Remove this ${s.hours} h ${s.kind} session for ${s.code}?`)) props.onDelete();
      }}>Remove session</button>
    </div>
  );
}

function CourseIdentity({ code, name, duplicate, change }: {
  code: string; name: string; duplicate: (value: string) => boolean;
  change: (patch: Partial<Pick<SessionSpec, "code" | "name">>) => void;
}) {
  const [collision, setCollision] = useState("");
  const [touched, setTouched] = useState({ code: !/^[A-Za-z0-9]{2,12}$/.test(code), name: !name.trim() });
  const codeError = collision ? "Code already in use." :
    touched.code && !/^[A-Za-z0-9]{2,12}$/.test(code) ? "Use 2–12 letters or digits." : "";
  const nameError = touched.name && !name.trim();
  return <>
    <div className="identity-field">
      <input className="code" autoComplete="off" value={collision || code} aria-label="Course unit code" maxLength={12}
        aria-invalid={!!codeError} onBlur={() => setTouched(t => ({ ...t, code: true }))}
        onChange={e => {
          const next = e.target.value.trim();
          if (duplicate(next)) return setCollision(next);
          setCollision("");
          change({ code: next });
        }} />
      {codeError && <span role="alert" className="field-error">{codeError}</span>}
    </div>
    <div className="identity-field grow">
      <input autoComplete="off" value={name} aria-label="Course unit name" maxLength={90}
        aria-invalid={nameError} onBlur={() => setTouched(t => ({ ...t, name: true }))}
        onChange={e => change({ name: e.target.value })} />
      {nameError && <span role="alert" className="field-error">Enter a course unit name.</span>}
    </div>
  </>;
}

function SessionsTab({ draft, edit, rules, openLabs }: { draft: Dataset; edit: Edit; rules?: Rules; openLabs: boolean }) {
  const retakersOn = rules?.retakers.enabled ?? true;
  useDismissOutside("details.colour[open]", (panel, escape) => {
    panel.removeAttribute("open");
    if (escape) panel.querySelector("summary")?.focus();
  });
  const [search, setSearch] = useState("");
  const [cohort, setCohort] = useState("");
  // Session IDs survive course renames; tracking the whole group also handles deleting its first row.
  const [labsOnly, setLabsOnly] = useState(openLabs);
  const labSessions = draft.sessions.filter(s => s.room_type === 'technical_lab');
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const target = location.hash.slice(1);
    return new Set(draft.sessions.filter(s => (openLabs && s.room_type === 'technical_lab') ||
      [s.id, encodeURIComponent(s.id)].some(id => target === `session-${id}`) ||
      [s.code, encodeURIComponent(s.code)].some(code => target === `course:${code}`)).map(s => s.id));
  });
  const isOpen = (group: { sessions: SessionSpec[] }) => group.sessions.some(s => expanded.has(s.id));
  function setOpen(sessions: SessionSpec[], open: boolean) {
    setExpanded(previous => {
      if (sessions.every(s => previous.has(s.id) === open)) return previous;
      const next = new Set(previous);
      for (const s of sessions) open ? next.add(s.id) : next.delete(s.id);
      return next;
    });
  }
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
      // Keep the editor visible while replacing the last selected cohort.
      (!labsOnly || g.sessions.some(s => s.room_type === 'technical_lab')) &&
      (!cohort || g.sessions.some((s) => !s.cohorts.length || s.cohorts.includes(cohort))) &&
      (!q || g.code.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.sessions.some((s) => [s.lecturer, ...s.co_lecturers ?? [], ...s.assistants].some(id => id.toLowerCase().includes(q)))),
  );

  const blank = (code: string, name: string, cohorts: string[], color: string): SessionSpec => ({
    id: newId(), code, name, kind: "theory", hours: 2, room_type: "lecture_room",
    lecturer: draft.lecturers[0]?.id ?? "", co_lecturers: [], assistants: [], cohorts, elective_group: null, shared_with: null, color,
    retaker_cohorts: [], required_hours: null, required_practical_hours: null,
  });

  return (
    <>

      <div className="row toolbar">
        <input className="grow" type="search" aria-label="Search course units" placeholder="Search course unit, code or lecturer…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Filter by cohort" value={cohort} onChange={(e) => setCohort(e.target.value)}>
          <option value="">All cohorts</option>
          {draft.cohorts.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="course-bulk">
          {(labSessions.length > 0 || labsOnly) && <button type="button" className={labsOnly ? 'chip on' : 'chip'} aria-pressed={labsOnly}
            onClick={() => {
              if (!labsOnly) {
                setSearch('');
                setCohort('');
                setOpen(labSessions, true);
              }
              setLabsOnly(!labsOnly);
            }}>Technical labs ({labSessions.length})</button>}
          <button type="button" className="ghost small" disabled={visible.every(isOpen)}
            onClick={() => setOpen(visible.flatMap(g => g.sessions), true)}>Expand all</button>
          <button type="button" className="ghost small" disabled={!visible.some(isOpen)}
            onClick={() => setOpen(visible.flatMap(g => g.sessions), false)}>Collapse all</button>
        </div>
      </div>

      {groups.length > 0 && visible.length === 0 && (
        <div className="row">
          <p className="muted">No course units match your filters.</p>
          <button type="button" onClick={() => { setSearch(""); setCohort(""); setLabsOnly(false); }}>Clear filters</button>
        </div>
      )}

      {visible.map((g) => {
        const ids = new Set(g.sessions.map((s) => s.id));
        const perCohort = cohortHours(g.sessions);
        const req = g.sessions.find((s) => s.required_hours != null)?.required_hours ?? null;
        const reqPrac = g.sessions.find((s) => s.required_practical_hours != null)?.required_practical_hours ?? null;
        const errors = requirementErrors(req, reqPrac);
        const issue = errors.total || errors.practical || perCohort.some(row => compareHours(row, req, reqPrac).length) ||
          g.sessions.some(s => !s.cohorts.length || groupError(s, draft.sessions) || timeWindowError(s, rules));
        const setReq = (a: number | null, b: number | null) =>
          edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) { s.required_hours = a; s.required_practical_hours = b; } }));
        const groupColor = g.sessions.find((s) => s.color)?.color ?? "#d9d9d9";
        const retakerList = [...new Set(g.sessions.flatMap(s => s.retaker_cohorts))];
        const retakerId = `retakers-${g.key}`;
        const setRetakers = (list: string[]) =>
          edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) s.retaker_cohorts = list.filter((c) => !s.cohorts.includes(c)); }));
        const setColor = (c: string) => edit((d) => d.sessions.forEach((s) => { if (ids.has(s.id)) s.color = c; }));
        return (
          <section className="card course-card" id={"course:" + g.code} key={g.key}>
            <header className="coursehead">
              <CourseIdentity code={g.code} name={g.name} duplicate={code =>
                draft.sessions.some(s => !ids.has(s.id) && s.code.toLowerCase() === code.toLowerCase())}
                change={patch => edit(d => d.sessions.forEach(s => { if (ids.has(s.id)) Object.assign(s, patch); }))} />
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
              <button type="button" className={retakerList.length ? 'chip on' : 'chip'} aria-controls={retakerId}
                      style={{whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: '100%'}}
                      onClick={() => {
                        setOpen(g.sessions, true);
                        requestAnimationFrame(() => document.getElementById(retakerId)?.focus());
                      }}>
                {retakerList.length ? `Retakers: ${retakerList.join(', ')}` : 'Add retaker cohorts'}
              </button>
              <span className="muted small">{g.sessions.length} session{g.sessions.length === 1 ? "" : "s"}</span>
              <span className="course-issue small" hidden={!issue}>Check course unit</span>
            </header>

            <details className="course-panel" open={isOpen(g)} onToggle={e => {
              if (e.target === e.currentTarget) setOpen(g.sessions, e.currentTarget.open);
            }}>
            <summary aria-label={`Course unit details for ${g.code} ${g.name}`} title="Show or hide course unit details" />
            {isOpen(g) && <>
            <WeeklyHours rows={perCohort} total={req} practical={reqPrac} change={setReq} />

            <RetakerCohorts id={retakerId} cohorts={draft.cohorts} attending={g.sessions.flatMap(s => s.cohorts)}
              selected={retakerList} change={setRetakers} enabled={retakersOn} />

            {g.sessions.map((s) => (
              <SessionRow key={s.id} s={s} rules={rules} draft={draft} edit={edit}
                          onDelete={() => edit(d => {
                            d.sessions = d.sessions.filter(x => x.id !== s.id);
                            if (s.shared_with) d.sessions.forEach(x => { if (x.shared_with === s.shared_with) x.shared_with = null; });
                          })} />
            ))}

            <div className="row">
              <button type="button" className="ghost" onClick={() => {
                const first = g.sessions[0];
                edit((d) => { d.sessions.push({ ...blank(first.code, first.name, [...first.cohorts], first.color ?? suggestColor(d, first.cohorts)), lecturer: first.lecturer, room_type: first.room_type, retaker_cohorts: [...retakerList], required_hours: req, required_practical_hours: reqPrac, time_window: commonWindow(g.sessions) }); }, "Session added");
              }}>+ Add session</button>
              <span className="grow" />
              <button type="button" className="ghost danger" onClick={() => {
                if (!window.confirm(`Remove ${g.code} and all its sessions?`)) return;
                const pairs = new Set(g.sessions.map(s => s.shared_with).filter(Boolean));
                edit(d => {
                  d.sessions = d.sessions.filter(s => !ids.has(s.id));
                  d.sessions.forEach(s => { if (pairs.has(s.shared_with)) s.shared_with = null; });
                });
              }}>Remove course unit</button>
            </div>
            </>}
            </details>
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
  const role = (id: string) => draft.sessions.some(s => s.co_lecturers?.includes(id)) ? "Co-lecturer" :
    draft.sessions.some(s => s.assistants.includes(id)) ? "Assistant" : "";

  return (
    <section className="card">
      <p className="hint">Initials are what the timetable shows. A lecturer who teaches or assists a session keeps their initials fixed; you can still edit their name.</p>
      <div className="table">
        <div className="trow staff th"><span>Initials</span><span>Full name</span><span>Hours/week</span><span>Sessions</span><span>Actions</span></div>
        {draft.lecturers.map((l, i) => {
          const u = use.get(l.id);
          const locked = !!u || !!role(l.id);
          return (
            <div className="trow staff" key={i}>
              <input autoComplete="off" aria-label="Lecturer initials" value={l.id} disabled={locked} title={locked ? "In use — change the sessions first" : ""}
                     onChange={(e) => edit((d) => (d.lecturers[i].id = e.target.value.trim()))} />
              <input autoComplete="off" aria-label="Lecturer full name" value={l.name} onChange={(e) => edit((d) => (d.lecturers[i].name = e.target.value))} />
              <span className={locked ? "" : "muted"}>{u ? u.hours + " h" : role(l.id) || "0 h"}</span>
              <span className={u ? "" : "muted"}>{u?.n ?? (locked ? "—" : 0)}</span>
              <DeleteResource section="lecturers" index={i} draft={draft} edit={edit} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function RoomName({ name, rooms, rename }: { name: string; rooms: Dataset["rooms"]; rename: (value: string) => void }) {
  // Keep incomplete or duplicate names local so blocks never move to another room while typing.
  const [input, setInput] = useState<string | null>(null);
  const value = input ?? name;
  const error = !/^[A-Za-z0-9_-]{1,30}$/.test(value) ? "Use 1–30 letters, digits, hyphens or underscores."
    : rooms.some(r => r.name !== name && r.name.toLowerCase() === value.toLowerCase()) ? "Room name already in use." : "";
  function commit() {
    if (!error && value !== name) rename(value);
    setInput(null);
  }
  return <div className="identity-field">
    <input autoComplete="off" aria-label="Room name" value={value} aria-invalid={!!error}
      onChange={e => setInput(e.target.value.trim())} onBlur={commit}
      onKeyDown={e => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setInput(null);
      }} />
    {error && <span className="field-error" role="alert">{error}</span>}
  </div>;
}

function RoomsTab({ draft, edit, rules }: { draft: Dataset; edit: Edit; rules?: Rules }) {
  const qc = useQueryClient();
  function renameRoom(index: number, name: string) {
    const previous = draft.rooms[index].name;
    edit(d => {
      d.rooms[index].name = name;
      for (const s of d.sessions) if (s.required_lab === previous) s.required_lab = name;
    });
    if (rules?.unavailability.some(block => block.room === previous)) {
      queueSave(qc, "rules", { ...rules, unavailability: rules.unavailability.map(block =>
        block.room === previous ? { ...block, room: name } : block) });
    }
  }
  return (
    <section className="card">
      <p className="hint">
        Choose <b>Technical lab</b> in a Course Unit session to assign a specific lab or let the scheduler choose.
        Rooms blocked at certain times (used by another school) are set on the Rules page.
      </p>
      <div className="table">
        <div className="trow th rooms"><span>Room name</span><span>Type</span><span>Actions</span></div>
        {draft.rooms.map((r, i) => (
          <div className="trow rooms" key={i}>
            <RoomName name={r.name} rooms={draft.rooms} rename={name => renameRoom(i, name)} />
            <select value={r.type} onChange={(e) => edit(d => {
              d.rooms[i].type = e.target.value as RoomType;
              if (d.rooms[i].type !== 'technical_lab') {
                for (const s of d.sessions) if (s.required_lab === r.name) s.required_lab = null;
              }
            })}>
              {ROOM_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <DeleteResource section="rooms" index={i} draft={draft} edit={edit} rules={rules} />
          </div>
        ))}
      </div>
    </section>
  );
}

function CohortsTab({ draft, edit }: { draft: Dataset; edit: Edit }) {
  const count = (c: string) => draft.sessions.filter(s => s.cohorts.includes(c)).length;
  return (
    <section className="card">
      <p className="hint">A cohort is a class that moves through the timetable together, for example ECE-Y3. Cohorts with sessions keep their name fixed.</p>
      <div className="table">
        <div className="trow th cohorts"><span>Cohort</span><span>Sessions</span><span>Actions</span></div>
        {draft.cohorts.map((c, i) => {
          const n = count(c);
          const locked = n > 0 || draft.sessions.some(s => s.retaker_cohorts.includes(c));
          return (
            <div className="trow cohorts" key={i}>
              <input autoComplete="off" aria-label="Cohort name" value={c} disabled={locked} title={locked ? "In use — change the sessions first" : ""}
                     onChange={(e) => edit((d) => (d.cohorts[i] = e.target.value.trim()))} />
              <span className={n ? "nonzero" : "muted"}>{n}</span>
              <DeleteResource section="cohorts" index={i} draft={draft} edit={edit} />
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
  const pending = usePending();
  const busy = useIsMutating() > 0;
  const dsQ = useQuery({ queryKey: ["dataset"], queryFn: api.dataset });
  const rulesQ = useQuery({ queryKey: ["rules"], queryFn: api.rules });
  const draft = pending.dataset ?? dsQ.data ?? null;
  const hash = location.hash.slice(1);
  const [tab, setTab] = useState<Tab>(hash === "add-room" ? "rooms" : "sessions");
  const [view, setView] = useState<View>(hash.startsWith("session-") || hash.startsWith("course:") || hash === "courses" ? "records" : "entry");
  const [revision, setRevision] = useState(0);
  const [openLabs, setOpenLabs] = useState(false);
  useEffect(() => {
    if (!draft || !hash) return;
    const target = document.getElementById(hash) ?? document.getElementById(decodeURIComponent(hash));
    const panel = target?.closest('.course-card')?.querySelector<HTMLDetailsElement>('.course-panel');
    if (panel) panel.open = true;
    const input = target?.querySelector<HTMLElement>(hash.startsWith("course:") ? ".requirements input" : "select, input");
    input?.focus();
    target?.scrollIntoView({ block: "center" });
  }, [!!draft, hash]);

  const problems = useMemo(() => (draft ? localProblems(draft) : []), [draft]);

  if (!draft) return dsQ.isError
    ? <p role="alert">Couldn’t load timetable data. <button onClick={() => dsQ.refetch()}>Try again</button></p>
    : <p role="status" className="muted">Loading data…</p>;

  const edit: Edit = (fn, message) => {
    const next = structuredClone(draft);
    fn(next);
    syncElectiveColours(draft.sessions, next.sessions);
    queueSave(qc, "dataset", next, message);
  };
  const blocked = problems.length > 0;
  const sections = [
    { id: "sessions", label: "Course Units", count: new Set(draft.sessions.map(s => s.code)).size },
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
  const replaceDraft = () => {
    setOpenLabs(false);
    clearEntryDrafts();
    setRevision(n => n + 1);
  };
  const startNew = () => {
    if (!window.confirm("Start a new timetable? This clears saved course units, cohorts, lecturers, rooms and room blocks. Export your current data first if you need a copy.")) return;
    const rules = pending.rules ?? rulesQ.data;
    if (rules?.unavailability.length) queueSave(qc, "rules", { ...rules, unavailability: [] });
    queueSave(qc, "dataset", { lecturers: [], rooms: [], cohorts: [], sessions: [] });
    replaceDraft();
    setView("entry");
    setTab("sessions");
  };
  const active = sections.find(s => s.id === tab)!;
  const manual = view === "entry" || view === "records";

  return (
    <div className="page data-page">
      <div className="titlebar">
        <h2>Timetable data</h2>
        <div className="titlebar-actions">
          <button type="button" disabled={busy || !rulesQ.data} onClick={startNew}>New timetable</button>
          <GenerateButton />
        </div>
      </div>
      <nav className="tabs" aria-label="Data views">
        {views.map(v => (
          <button type="button" key={v.id} className={`${v.id}-view${view === v.id ? " on" : ""}`}
            aria-current={view === v.id ? "page" : undefined} disabled={busy}
             onClick={() => { setOpenLabs(false); setView(v.id); }}>{v.label}</button>
        ))}
      </nav>
      {view === "entry" && (
        <fieldset className="card institution-fields" disabled>
          <legend>Institution details</legend>
          <label>University
            <input name="university" defaultValue="Soroti University" />
          </label>
          <label>School name
            <input name="school" defaultValue="School of Engineering and Technology" />
          </label>
          <label>School abbreviation
            <input name="school-abbreviation" defaultValue="SET" />
          </label>
        </fieldset>
      )}
      {manual && (
        <div className="row section-switch">
          <nav className="seg" aria-label="Data categories">
            {sections.map(s => (
              <button type="button" key={s.id} className={tab === s.id ? "on" : ""} aria-pressed={tab === s.id}
                disabled={busy} onClick={() => { setTab(s.id); }}>
                {s.label}{view === "records" && ` (${s.count})`}
              </button>
            ))}
          </nav>

        </div>
      )}
      <datalist id="elective-groups">{[...new Set(draft.sessions.map(s => s.elective_group))].map(g => g && <option key={g} value={g} />)}</datalist>
      <datalist id="shared-links">{[...new Set(draft.sessions.map(s => s.shared_with))].map(g => g && <option key={g} value={g} />)}</datalist>
      <fieldset className="data-editor" key={revision} disabled={busy} hidden={view !== "entry"}>
        <legend className="data-editor-legend">Add timetable data</legend>
        <div id="add-course" hidden={tab !== "sessions"}>
          <CourseEntry draft={draft} edit={edit} rules={pending.rules ?? rulesQ.data} />
        </div>
        {(["cohorts", "lecturers", "rooms"] as const).map(section => (
          <section key={section} id={section === "rooms" ? "add-room" : undefined} hidden={tab !== section} className="card">
            <EntryForm section={section} draft={draft} edit={edit} />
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
              {tab === "sessions" && <SessionsTab draft={draft} edit={edit} rules={pending.rules ?? rulesQ.data} openLabs={openLabs} />}
              {tab === "lecturers" && <LecturersTab draft={draft} edit={edit} />}
              {tab === "rooms" && <RoomsTab draft={draft} edit={edit} rules={pending.rules ?? rulesQ.data} />}
              {tab === "cohorts" && <CohortsTab draft={draft} edit={edit} />}
            </>
          )}
        </fieldset>
      )}
      {!manual && <ImportTab key={view} samplesOnly={view === "samples"} onChanged={replaceDraft}
        reviewLabs={draft.sessions.some(s => s.room_type === 'technical_lab') ? () => {
          setOpenLabs(true);
          setTab('sessions');
          setView('records');
        } : undefined} />}
      {manual && blocked && tab !== "sessions" && <div role="alert" className="error">{problems.map(p => <div key={p}>{p}</div>)}</div>}
    </div>
  );
}
