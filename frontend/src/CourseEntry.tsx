import { useRef, useState } from "react";
import { useEntryDraft } from "./Autosave";
import { DeleteButton, dismissBackdrop, Suggest } from "./Controls";
import { ORIGINAL_PALETTE, ROOM_TYPES, type Dataset, type RoomType, type SessionSpec } from "./api";
import { EntryForm, type Edit, type Resource } from "./EntryForm";

import { TeachingTeam } from "./TeachingTeam";
import { RetakerCohorts } from "./RetakerCohorts";
import { commonWindow, TimeWindow, timeWindowError } from "./TimeWindow";
import type { Rules } from "./api";
import { cohortHours, WeeklyHours, requirementErrors } from "./WeeklyHours";
import { SessionGroups, groupError, canSplit, SplitPractical, LabAssignment, type Groups } from "./SessionGroups";

type Session = Partial<Groups> & Pick<SessionSpec, "time_window" | "required_lab"> & { co_lecturers?: string[]; cohorts: string[]; assistants: string[]; split_by_cohort: boolean; kind: SessionSpec["kind"] | ""; hours: number | ""; lecturer: string; room_type: RoomType | "" };
const blank = (): Session => ({ cohorts: [], assistants: [], co_lecturers: [], split_by_cohort: false, kind: "", hours: "", lecturer: "", room_type: "" });

export function CourseEntry({ draft, edit, rules }: { draft: Dataset; edit: Edit; rules?: Rules }) {
  const [code, setCode] = useEntryDraft("code", "");
  const [name, setName] = useEntryDraft("name", "");
  const [sessions, setSessions] = useEntryDraft("sessions", [blank()]);
  const [retakers, setRetakers] = useEntryDraft<string[]>('retaker-cohorts', []);
  const attending = sessions.flatMap(row => row.cohorts);
  const selectedRetakers = retakers.filter(c => draft.cohorts.includes(c) && !attending.includes(c));
  const [index, setIndex] = useEntryDraft("session-index", 0);
  type Related = Exclude<Resource, "lecturers">;
  const [adding, setAdding] = useState<Related | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [total, setTotal] = useEntryDraft<number | null>("total", null);
  const [practical, setPractical] = useEntryDraft<number | null>("practical", null);
  const form = useRef<HTMLFormElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const current = sessions[index] ?? sessions[0];
  const update = (patch: Partial<Session>) => {
    setSessions(rows => rows.map((row, i) => {
      if (i !== index) return row;
      const next = { ...row, ...patch };
      if (next.room_type !== 'technical_lab') next.required_lab = null;
      if (!canSplit(next)) next.split_by_cohort = false;
      return next;
    }));
  };
  const cohorts = current.cohorts;
  const setCohorts = (values: string[]) => {
    setRetakers(selectedRetakers.filter(c => !values.includes(c)));
    update({ cohorts: values });
  };
  const addButton = (section: Related, label: string) => (
    <button type="button" onClick={() => {
      setAdding(section);
      dialog.current?.showModal();
      requestAnimationFrame(() => dialog.current?.querySelector("input")?.focus());
    }}>+ {label}</button>
  );

  const clean = code.trim();
  const codeError = !/^[A-Za-z0-9]{2,12}$/.test(clean) ? "Use 2–12 letters or digits." :
    draft.sessions.some(s => s.code.toLowerCase() === clean.toLowerCase()) ? "Code in use. Add sessions in Entered data." : "";
  const nameError = name.trim() ? "" : "Enter a course unit name.";
  const bookings = [...draft.sessions, ...sessions];
  const errors = sessions.map(s => ({
    cohort: !s.cohorts.length || s.cohorts.some(c => !draft.cohorts.includes(c)) ? "Select a registered cohort." : "",
    kind: !s.kind ? "Choose a session type." : "",
    hours: !s.hours ? "Choose weekly hours." : "",
    time: timeWindowError(s, rules),
    room: !draft.rooms.some(r => r.type === s.room_type) ? "Select an available room type." :
      s.required_lab && !draft.rooms.some(r => r.type === s.room_type && r.name === s.required_lab) ? "Choose an available lab or Automatic." : "",
    staff: !s.lecturer ? "Choose a lecturer." :
      [s.lecturer, ...s.co_lecturers ?? [], ...s.assistants].some(id => !draft.lecturers.some(l => l.id === id))
        ? "Replace or remove unregistered staff." : "",
    group: groupError(s, bookings),
  }));
  const error = errors[index];
  const message = (value: string) => attempted && value && <span className="field-error" role="alert">{value}</span>;

  function addCourse() {
    const bad = errors.findIndex(row => Object.values(row).some(Boolean));
    if (codeError || nameError || Object.values(requirementErrors(total, practical)).some(Boolean) || bad >= 0) {
      setAttempted(true);
      if (bad >= 0) setIndex(bad);
      requestAnimationFrame(() => {
        const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: "center" });
      });
      return;
    }
    const used = new Set(draft.sessions.filter(s => s.cohorts.some(c => attending.includes(c))).map(s => s.color));
    const color = ORIGINAL_PALETTE.find(c => !used.has(c)) ?? ORIGINAL_PALETTE[0];
    const created: SessionSpec[] = [];
    for (const row of sessions) {
      const { kind, hours, room_type, lecturer } = row;
      if (!kind || !hours || !room_type) return;
      created.push({
        id: Math.random().toString(36).slice(2, 10), code: clean, name: name.trim(), kind, hours, room_type, lecturer,
        cohorts: [...row.cohorts], split_by_cohort: row.split_by_cohort, color, co_lecturers: row.co_lecturers ?? [], assistants: [...row.assistants], retaker_cohorts: [...selectedRetakers],
        elective_group: row.elective_group?.trim() || null, shared_with: row.shared_with?.trim() || null,
        required_hours: total, required_practical_hours: practical, time_window: row.time_window ?? null, required_lab: row.required_lab ?? null,
      });
    }
    edit(d => d.sessions.unshift(...created), clean + " added");
    setAttempted(false);
    setTotal(null);
    setPractical(null);
    setCode("");
    setName("");
    setSessions([blank()]);
    setRetakers([]);
    setIndex(0);
    first.current?.focus();
  }

  return (
    <>
      <form ref={form} autoComplete="off" className="card course-entry" onSubmit={event => { event.preventDefault(); addCourse(); }}>
        <div className="course-fields">
          <label>Course unit code<Suggest ref={first} aria-invalid={attempted && !!codeError} field="course-code" options={draft.sessions.map(s => s.code)} value={code} change={setCode} placeholder="CS204" maxLength={12} />{message(codeError)}</label>
          <label>Course unit name<Suggest aria-invalid={attempted && !!nameError} field="course-name" options={draft.sessions.map(s => s.name)} value={name} change={setName} placeholder="Data Structures" maxLength={90} />{message(nameError)}</label>
          <div>
            <label htmlFor="cohort-select">Cohorts attending</label>
            <div className="entry-pair">
              <select aria-invalid={attempted && !!error.cohort} id="cohort-select" value="" onChange={e => setCohorts([...cohorts, e.target.value])}>
                <option value="" disabled>{cohorts.length ? "Select another" : "Select a cohort"}</option>
                {draft.cohorts.filter(c => !cohorts.includes(c)).map(c => <option key={c}>{c}</option>)}
              </select>
              {addButton("cohorts", "Cohort")}
            </div>
            {message(error.cohort)}
            {cohorts.length > 0 && <div className="selected-cohorts">{cohorts.map(c =>
              <span className="assigned" key={c}>{c}<DeleteButton label={`Remove ${c} from session`}
                onClick={() => setCohorts(cohorts.filter(item => item !== c))} /></span>)}</div>}
          </div>
        </div>
        <RetakerCohorts cohorts={draft.cohorts} attending={attending} selected={selectedRetakers} change={setRetakers} enabled={rules?.retakers.enabled} />
        <WeeklyHours rows={cohortHours(sessions)} total={total} practical={practical} change={(a, b) => { setTotal(a); setPractical(b); }} />
        <div className="session-nav">
          <strong>Weekly sessions</strong>
          <select aria-label="Current session" value={index} onChange={e => setIndex(Number(e.target.value))}>
            {sessions.map((s, i) => <option key={i} value={i}>Session {i + 1} {s.kind && `(${s.kind})`}{errors[i].time && " — time conflict"}</option>)}
          </select>
          <button type="button" onClick={() => { setSessions([...sessions, { ...blank(), cohorts: [...cohorts], time_window: commonWindow(sessions) }]); setIndex(sessions.length); }}>+ Session</button>
          {sessions.length > 1 && <DeleteButton label="Remove session" onClick={() => {
            setSessions(sessions.filter((_, i) => i !== index));
            setIndex(Math.max(0, index - 1));
          }} />}
        </div>
        <div className="session-fields">
          <label>Session type<select aria-invalid={attempted && !!error.kind} value={current.kind} onChange={e => update({ kind: e.target.value as Session["kind"] })}>
            <option value="">Choose type</option><option value="theory">Theory</option><option value="practical">Practical</option>
          </select>{message(error.kind)}</label>
          <label>Hours per week<select aria-invalid={attempted && !!error.hours} value={current.hours} onChange={e => update({ hours: Number(e.target.value) || "" })}>
            <option value="">Hours</option>{[1,2,3,4,5,6,7,8].map(h => <option key={h}>{h}</option>)}
          </select>{message(error.hours)}</label>
          <div><label htmlFor="course-room">Room type</label>
            <div className="entry-pair">
              <select aria-invalid={attempted && !!error.room} id="course-room" value={current.room_type} onChange={e => update({ room_type: e.target.value as RoomType })}>
                <option value="">Choose room type</option>
                {ROOM_TYPES.map(t => <option key={t.id} value={t.id} disabled={!draft.rooms.some(r => r.type === t.id)}>{t.label}</option>)}
              </select>
              {addButton("rooms", "Room")}
            </div>
            {message(error.room)}
          </div>
        </div>
        {current.room_type === 'technical_lab' && <LabAssignment rooms={draft.rooms} value={current.required_lab} change={required_lab => update({ required_lab })} />}
        <TimeWindow row={current} rows={sessions} rules={rules} change={(time_window, all) => {
          if (all) setSessions(rows => rows.map(row => ({ ...row, time_window })));
          else update({ time_window });
        }} />
        <SplitPractical row={current} change={split_by_cohort => update({ split_by_cohort })} />
        <TeachingTeam key={index} draft={draft} team={current} edit={edit} change={update} error={attempted ? error.staff : ""} />
        <div className="course-actions">
          <SessionGroups key={"groups" + index} row={current} change={update} error={attempted ? error.group : ""} />
          <div className="entry-submit">
            <span className="muted small">Session {index + 1} of {sessions.length}</span>
            <button type="submit" className="primary">Add course unit</button>
          </div>
        </div>
      </form>
      <dialog ref={dialog} aria-labelledby="add-related" className="related-entry" onClick={dismissBackdrop} onClose={() => setAdding(null)}>
        <div className="entry-submit">
          <h3 id="add-related">Add {adding === "rooms" ? "room" : "cohort"}</h3>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
        {adding && <EntryForm section={adding} draft={draft} edit={edit} onAdded={(value, type) => {
          if (adding === "cohorts") setCohorts([...cohorts, value]);
          if (type) update({ room_type: type });
          dialog.current?.close();
        }} />}
      </dialog>
    </>
  );
}
